// Post-meeting pipeline: transcribe -> Claude notes -> deliver (webhooks).
import * as meetings from "./meetings.js";
import { transcribe } from "./transcribe.js";
import { summarize, provider } from "./claude.js";
import { config } from "./config.js";
import * as actions from "./actions.js";
import { tasksFromMeeting } from "./workspace.js";
import { waitUntil } from "@vercel/functions";

const running = new Set();

// Runs in the background after the HTTP response. On Vercel, waitUntil keeps the
// function alive until processing finishes; locally it is a no-op.
export function processMeeting(id, opts = {}) {
  if (running.has(id)) return;
  running.add(id);
  const job = run(id, opts)
    .catch((e) => console.error(`[pipeline] ${id}:`, e))
    .finally(() => running.delete(id));
  waitUntil(job);
}

async function run(id, { skipTranscription = false } = {}) {
  let m = await meetings.get(id);
  const step = async (status) => {
    m.status = status;
    m.error = null;
    await meetings.save(m);
  };
  try {
    if (!skipTranscription || !m.transcript) {
      if (!m.media.audio && !m.media.video) throw new Error("No audio was captured for this meeting.");
      await step("transcribing");
      const { file, cleanup } = await meetings.mediaFile(id, m.media.audio ? "audio" : "video");
      try {
        m.transcript = await transcribe(file);
      } finally {
        await cleanup();
      }
      if (!m.durationSec && m.transcript.segments.length) m.durationSec = Math.round(m.transcript.segments.at(-1).end);
      await meetings.save(m);
    }
    if (!m.transcript.segments.length) throw new Error("Transcription returned no speech.");

    if (await provider()) {
      await step("summarizing");
      m.summary = await summarize(m);
      if (m.autoTitle !== false && m.summary.title && /^Meeting \d|^Untitled|^Imported/.test(m.title)) m.title = m.summary.title;
      m.actionItems = actions.merge(m.actionItems, actions.fromClaude(m.summary));
    } else {
      m.actionItems = actions.merge(m.actionItems, actions.extract(m));
    }
    // Action items owned by a teammate land on their task list.
    await tasksFromMeeting(m).catch((e) => console.error("[tasks]", e));
    await step("ready");
    await deliver(m);
  } catch (e) {
    m.status = "failed";
    m.error = e.message;
    await meetings.save(m);
    throw e;
  }
}

// Push every finished meeting to the configured webhooks (Slack, Teams, Zapier, n8n, your own API...).
async function deliver(m) {
  if (!config.webhooks.length) return;
  const link = `${config.publicUrl}/#/m/${m.id}`;
  for (const url of config.webhooks) {
    let body;
    if (url.includes("hooks.slack.com")) {
      const s = m.summary;
      const todo = actions.items(m).map((a) => `• ${a.text}${a.owner ? ` — *${a.owner}*` : ""}`).join("\n");
      body = {
        text: `*${m.title}* (${meetings.fmtTime(m.durationSec)})\n${s?.summary || "Transcript ready."}${
          todo ? `\n\n*Action items*\n${todo}` : ""
        }\n<${link}|Open meeting>`,
      };
    } else {
      body = {
        event: "meeting.ready",
        link,
        meeting: meetings.view(m, { full: true }),
        markdown: meetings.toMarkdown(m),
      };
    }
    const entry = { url: url.replace(/\/\/([^/]+).*/, "//$1/…"), at: new Date().toISOString() };
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      entry.status = r.status;
    } catch (e) {
      entry.error = e.message;
    }
    m.deliveries = [...(m.deliveries || []), entry].slice(-10);
  }
  await meetings.save(m);
}
