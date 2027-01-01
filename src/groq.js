// Groq (OpenAI-compatible, free tier) as the notes / Q&A model when no Anthropic key is set.
// Key comes from GROQ_API_KEY or the admin "AI notes" settings (stored server-side).
import { storage } from "./storage.js";
import { transcriptText, fmtTime } from "./meetings.js";

const BASE = process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1";
const FILE = "integrations/ai.json";
const PREFERRED = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-3.1-8b-instant"];
const env = process.env;

export async function settings() {
  const s = (await storage.getJSON(FILE).catch(() => null)) || {};
  return {
    key: env.GROQ_API_KEY || s.groqKey || "",
    keyFromEnv: Boolean(env.GROQ_API_KEY),
    model: env.GROQ_MODEL || s.groqModel || PREFERRED[0],
    dgKey: env.DEEPGRAM_API_KEY || s.deepgramKey || "",
    dgFromEnv: Boolean(env.DEEPGRAM_API_KEY),
  };
}
// Deepgram key: DEEPGRAM_API_KEY, else the one saved under Team → AI notes.
export async function deepgramKey() {
  return (await settings()).dgKey;
}
const mask = (v) => (v ? `••••${v.slice(-4)}` : "");
export async function publicSettings() {
  const s = await settings();
  return { ready: Boolean(s.key), key: mask(s.key), keyFromEnv: s.keyFromEnv, model: s.model, models: PREFERRED,
    dgReady: Boolean(s.dgKey), dgKey: mask(s.dgKey), dgFromEnv: s.dgFromEnv };
}
export async function saveSettings(body) {
  const prev = (await storage.getJSON(FILE).catch(() => null)) || {};
  const k = String(body.key ?? "").trim();
  const dg = body.dgKey === undefined ? "••••" : String(body.dgKey).trim();
  const next = {
    ...prev,
    deepgramKey: dg.startsWith("••••") ? prev.deepgramKey || "" : dg,
    groqKey: k.startsWith("••••") ? prev.groqKey || "" : k,
    groqModel: String(body.model || prev.groqModel || PREFERRED[0]).trim().slice(0, 100),
  };
  await storage.putJSON(FILE, next);
  return publicSettings();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(s, body, { stream = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s.key}` },
      body: JSON.stringify({ model: s.model, ...body, ...(/gpt-oss|qwen3|deepseek-r1/i.test(s.model) ? { reasoning_effort: /gpt-oss/i.test(s.model) ? "low" : undefined, include_reasoning: false } : {}), stream }),
      signal: AbortSignal.timeout(120_000),
    });
    if (r.ok) return r;
    const text = await r.text();
    let msg = text.slice(0, 300);
    try { msg = JSON.parse(text).error?.message || msg; } catch {}
    // Free tier: tokens-per-minute limit. Wait as told, then retry.
    if (r.status === 429 && attempt < 6) {
      const wait = Number(r.headers.get("retry-after")) || Number(/try again in ([\d.]+)s/i.exec(msg)?.[1]) || 10;
      await sleep(Math.min(65, wait + 1) * 1000);
      continue;
    }
    // Model retired or unknown: switch to one this key can use.
    if ((r.status === 404 || /model.*(not exist|not found|decommission)/i.test(msg)) && attempt === 0) {
      const alt = await pickModel(s).catch(() => null);
      if (alt && alt !== s.model) {
        s.model = alt;
        if (!env.GROQ_MODEL) {
          const prev = (await storage.getJSON(FILE).catch(() => null)) || {};
          await storage.putJSON(FILE, { ...prev, groqModel: alt }).catch(() => {});
        }
        continue;
      }
    }
    if (r.status === 401) throw new Error("Groq rejected the API key. Check it under Team → AI notes.");
    throw new Error(`Groq ${r.status}: ${msg}`);
  }
}
async function pickModel(s) {
  const r = await fetch(`${BASE}/models`, { headers: { Authorization: `Bearer ${s.key}` } });
  const ids = ((await r.json()).data || []).map((m) => m.id);
  return PREFERRED.find((p) => ids.includes(p)) || ids.find((i) => !/whisper|guard|tts|playai|orpheus/i.test(i));
}
async function chatJSON(s, system, user, maxTokens = 4000) {
  const r = await call(s, {
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    response_format: { type: "json_object" },
    temperature: 0.2,
    max_tokens: maxTokens,
  });
  const j = await r.json();
  const out = j.choices?.[0]?.message?.content || "{}";
  try { return JSON.parse(out); } catch { return JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)); }
}

const SHAPE = `Return ONLY a JSON object with exactly these keys:
{"title": string (max 8 words), "summary": string (3-6 sentences), "key_points": [string], "decisions": [string],
 "action_items": [{"task": string starting with a verb, "owner": string or "", "due": string or ""}],
 "open_questions": [string], "topics": [{"title": string, "start_seconds": number}],
 "speakers": [{"label": speaker label exactly as in the transcript, "name": real name if stated, else ""}],
 "sentiment": "positive" | "neutral" | "mixed" | "negative"}`;
const SYSTEM = `You are a meeting analyst producing crisp, consulting-grade meeting notes.
Use only what is said. Never invent owners, dates or decisions. Keep each bullet to one line.
Topics are agenda segments in order with the second they start (timestamps are [mm:ss] or [h:mm:ss]).
The transcript comes from speech recognition: silently correct obvious mis-hearings.
${SHAPE}`;

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v == null ? "" : String(v));
function clean(n) {
  return {
    title: str(n.title).slice(0, 80),
    summary: str(n.summary),
    key_points: arr(n.key_points).map(str),
    decisions: arr(n.decisions).map(str),
    action_items: arr(n.action_items).map((a) => (typeof a === "string" ? { task: a, owner: "", due: "" } : { task: str(a.task), owner: str(a.owner), due: str(a.due) })).filter((a) => a.task),
    open_questions: arr(n.open_questions).map(str),
    topics: arr(n.topics).map((t) => ({ title: str(t.title), start_seconds: Number(t.start_seconds) || 0 })).filter((t) => t.title),
    speakers: arr(n.speakers).map((x) => ({ label: str(x.label), name: str(x.name) })).filter((x) => x.label),
    sentiment: ["positive", "neutral", "mixed", "negative"].includes(n.sentiment) ? n.sentiment : "neutral",
  };
}

// Free-tier requests are capped at a few thousand tokens, so long meetings are summarised in parts, then merged.
const CHUNK = 12_000; // characters ≈ 3.5k tokens
function chunks(text) {
  const out = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur.length + line.length > CHUNK && cur) { out.push(cur); cur = ""; }
    cur += line + "\n";
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// One JSON answer for a short task (e.g. drafting a ticket from a sentence).
export async function json(system, user, { maxTokens } = {}) {
  const s = await settings();
  if (!s.key) throw new Error("No AI key configured.");
  return chatJSON(s, system, user, maxTokens);
}

export async function summarize(meeting) {
  const s = await settings();
  if (!s.key) throw new Error("No AI key configured.");
  const head = `Meeting recorded ${meeting.createdAt}, duration ${fmtTime(meeting.durationSec)}.`;
  const parts = chunks(transcriptText(meeting, { names: false }));
  let notes;
  if (parts.length <= 1) {
    notes = clean(await chatJSON(s, SYSTEM, `${head}\n\n<transcript>\n${parts[0] || ""}</transcript>\n\nProduce the meeting notes as JSON.`));
  } else {
    const partial = [];
    for (const [i, p] of parts.entries())
      partial.push(clean(await chatJSON(s, SYSTEM, `${head} This is part ${i + 1} of ${parts.length}.\n\n<transcript>\n${p}</transcript>\n\nProduce notes for this part as JSON.`)));
    notes = clean(await chatJSON(s, `You merge partial notes of one meeting into final notes. Deduplicate, keep chronology, keep every action item with its owner. Summary covers the whole meeting.\n${SHAPE}`,
      `${head}\n\n<partial_notes>\n${JSON.stringify(partial)}\n</partial_notes>\n\nReturn the merged notes as JSON.`));
  }
  return { ...notes, model: `groq/${s.model}`, generatedAt: new Date().toISOString() };
}

// Streams an answer to onText; resolves with the full text.
export async function ask({ meetings, question, history = [], onText }) {
  const s = await settings();
  if (!s.key) throw new Error("No AI key configured.");
  const budget = Math.floor(16_000 / Math.max(1, meetings.length));
  const context = meetings.map((m) => {
    const t = transcriptText(m);
    return `<meeting title="${m.title}" date="${m.createdAt}">\n${m.summary ? `<notes>${JSON.stringify({ summary: m.summary.summary, decisions: m.summary.decisions, action_items: m.summary.action_items })}</notes>\n` : ""}<transcript>\n${t.length > budget ? `${t.slice(0, budget)}\n…(transcript truncated)` : t}\n</transcript>\n</meeting>`;
  }).join("\n\n");
  const r = await call(s, {
    messages: [
      { role: "system", content: `You answer questions about recorded meetings. Be concise and direct. Cite timestamps like [12:34] when quoting. If the answer is not in the meetings, say so.\n\n${context}` },
      ...history.slice(-10).map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: String(h.content || "") })),
      { role: "user", content: question },
    ],
    temperature: 0.3,
    max_tokens: 2000,
  }, { stream: true });
  let full = "", buf = "";
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      try {
        const t = JSON.parse(data).choices?.[0]?.delta?.content;
        if (t) { full += t; onText?.(t); }
      } catch {}
    }
  }
  return full;
}

export async function test() {
  const s = await settings();
  if (!s.key) throw Object.assign(new Error("Paste a Groq API key first"), { status: 400 });
  const r = await call(s, { messages: [{ role: "user", content: "Reply with the single word: ready" }], max_tokens: 200 });
  const j = await r.json();
  return { ok: true, model: s.model, reply: j.choices?.[0]?.message?.content?.trim() || "" };
}
