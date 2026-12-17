// Meeting repository: metadata + media, backed by the configured storage driver.
// While a meeting is live, the browser uploads 5-second chunks; each chunk is
// stored as its own object (works on serverless hosts where requests land on
// different machines). When recording ends the chunks are stitched together
// in order into one file.
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { pipeline } from "node:stream/promises";
import { config, isServerless } from "./config.js";
import { storage } from "./storage.js";

export const MEDIA = {
  audio: { file: "audio.webm", type: "audio/webm" },
  video: { file: "video.webm", type: "video/webm" },
};

const tmpRoot = path.join(isServerless ? os.tmpdir() : config.dataDir, "tmp");
fs.mkdirSync(tmpRoot, { recursive: true });

// In-process cache is only safe when a single long-lived server owns the data.
const useCache = !isServerless;
const cache = new Map(); // id -> meeting
let loaded = false;

const key = (id, file) => `meetings/${id}/${file}`;
const chunkPrefix = (id, kind) => `meetings/${id}/chunks/${kind}/`;
const chunkKey = (id, kind, seq) => `${chunkPrefix(id, kind)}${String(seq).padStart(6, "0")}.part`;

async function loadAll() {
  if (useCache && loaded) return [...cache.values()];
  const keys = await storage.list("meetings/");
  const all = (
    await Promise.all(keys.filter((k) => /^meetings\/[^/]+\/meeting\.json$/.test(k)).map((k) => storage.getJSON(k)))
  ).filter((m) => m?.id);
  if (useCache) {
    all.forEach((m) => cache.set(m.id, m));
    loaded = true;
  }
  return all;
}

export async function save(m) {
  m.updatedAt = new Date().toISOString();
  if (useCache) cache.set(m.id, m);
  await storage.putJSON(key(m.id, "meeting.json"), m);
  return m;
}

export async function create({ title, source = "recording", hasVideo = false, owner, calendar }) {
  const now = new Date();
  calendar = cleanCalendar(calendar);
  title = title?.trim() || calendar?.subject;
  const m = {
    id: `${now.toISOString().slice(0, 10)}-${crypto.randomBytes(4).toString("hex")}`,
    title:
      title?.trim() || `Meeting ${now.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`,
    source,
    ownerId: owner?.id || "admin",
    ownerName: owner?.name || owner?.username || "Administrator",
    shared: false,
    status: "recording", // recording -> transcribing -> summarizing -> ready | failed
    createdAt: now.toISOString(),
    durationSec: 0,
    media: { audio: false, video: false },
    hasVideo,
    transcript: null, // { provider, segments: [{start,end,speaker,text}] }
    summary: null, // Claude structured summary
    error: null,
    deliveries: [],
    calendar, // { subject, organizer, attendees, start, end, joinUrl, platform } from the desktop app
    actionItems: null,
  };
  return save(m);
}

export async function get(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  if (useCache && cache.has(id)) return cache.get(id);
  const m = await storage.getJSON(key(id, "meeting.json"));
  if (m && useCache) cache.set(id, m);
  return m;
}

export async function list() {
  return (await loadAll()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Store one recorder chunk. Idempotent: a retried upload overwrites the same object.
export async function appendChunk(m, kind, seq, buf) {
  const id = m.id;
  if (!Number.isInteger(seq) || seq < 0 || seq > 999999) throw Object.assign(new Error("bad chunk number"), { status: 400 });
  if (m.status !== "recording") throw Object.assign(new Error("meeting is not recording"), { status: 409 });
  await storage.putBuffer(chunkKey(id, kind, seq), buf, MEDIA[kind].type);
  // Heartbeat about once a minute so interrupted recordings can be detected.
  if (kind === "audio" && seq % 12 === 0) await save(m);
  return { nextSeq: seq + 1 };
}

// Stream an uploaded file (imported recording) straight into storage.
export async function writeUpload(id, kind, readable) {
  const dir = await fsp.mkdtemp(path.join(tmpRoot, "up-"));
  try {
    const file = path.join(dir, MEDIA[kind].file);
    await pipeline(readable, fs.createWriteStream(file));
    await storage.putFile(key(id, MEDIA[kind].file), file, MEDIA[kind].type);
    const m = await get(id);
    m.media[kind] = true;
    await save(m);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

// Stitch the recorded chunks into the final media files.
export async function commit(id, { durationSec } = {}) {
  const m = await get(id);
  for (const kind of Object.keys(MEDIA)) {
    const parts = (await storage.list(chunkPrefix(id, kind))).filter((k) => k.endsWith(".part")).sort();
    if (!parts.length) continue;
    const dir = await fsp.mkdtemp(path.join(tmpRoot, "join-"));
    try {
      const out = path.join(dir, MEDIA[kind].file);
      const tmp = path.join(dir, "part");
      for (const part of parts) {
        await storage.download(part, tmp);
        await fsp.appendFile(out, await fsp.readFile(tmp));
      }
      await storage.putFile(key(id, MEDIA[kind].file), out, MEDIA[kind].type);
      m.media[kind] = true;
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
    await storage.remove(chunkPrefix(id, kind));
  }
  await storage.remove(`meetings/${id}/chunks/`);
  if (durationSec) m.durationSec = Math.round(durationSec);
  return save(m);
}

// Local file path for a meeting's media (downloads from cloud storage into a temp file if needed).
export async function mediaFile(id, kind) {
  const k = key(id, MEDIA[kind].file);
  const local = await storage.localPath(k);
  if (local) return { file: local, cleanup: async () => {} };
  const dir = await fsp.mkdtemp(path.join(tmpRoot, "dl-"));
  const file = await storage.download(k, path.join(dir, MEDIA[kind].file));
  return { file, cleanup: () => fsp.rm(dir, { recursive: true, force: true }) };
}

export function sendMedia(id, kind, req, res) {
  return storage.sendMedia(key(id, MEDIA[kind].file), req, res, MEDIA[kind].type);
}

export async function remove(id) {
  cache.delete(id);
  await storage.remove(`meetings/${id}/`);
}

// Recordings left in "recording" (browser closed mid-meeting, server restart):
// after 10 quiet minutes, stitch whatever chunks arrived and process them.
export async function recoverInterrupted(onRecovered) {
  for (const m of await list()) {
    if (m.status !== "recording") continue;
    if (Date.now() - Date.parse(m.updatedAt || m.createdAt) < 10 * 60 * 1000) continue;
    const audio = await storage.list(chunkPrefix(m.id, "audio"));
    const video = await storage.list(chunkPrefix(m.id, "video"));
    if (audio.length || video.length) {
      const committed = await commit(m.id);
      committed.status = "transcribing";
      await save(committed);
      onRecovered?.(m.id);
    } else {
      m.status = "failed";
      m.error = "Recording was interrupted before any audio was saved.";
      await save(m);
    }
  }
}

// ---- Transcript helpers ---------------------------------------------------

export function fmtTime(sec = 0) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function speakerName(m, label) {
  const named = m.speakerNames?.[label] || m.summary?.speakers?.find((s) => s.label === label)?.name;
  return named || label;
}

export function transcriptText(m, { names = true } = {}) {
  const segs = m.transcript?.segments || [];
  return segs
    .map((s) => `[${fmtTime(s.start)}] ${s.speaker ? `${names ? speakerName(m, s.speaker) : s.speaker}: ` : ""}${s.text}`)
    .join("\n");
}

export function toMarkdown(m) {
  const s = m.summary;
  const out = [`# ${m.title}`, "", `*${new Date(m.createdAt).toUTCString()} · ${fmtTime(m.durationSec)}*`, ""];
  const c = m.calendar;
  if (c?.organizer) out.push(`Organizer: ${c.organizer}  `);
  if (c?.attendees?.length) out.push(`Attendees: ${c.attendees.join(", ")}`, "");
  if (s) {
    out.push("## Summary", "", s.summary, "");
    if (s.decisions?.length) out.push("## Decisions", "", ...s.decisions.map((d) => `- ${d}`), "");
    if (s.open_questions?.length) out.push("## Open questions", "", ...s.open_questions.map((q) => `- ${q}`), "");
  }
  const actions = m.actionItems || s?.action_items?.map((a) => ({ text: a.task, owner: a.owner, due: a.due })) || [];
  if (actions.length)
    out.push("## Action items", "", ...actions.map((a) => `- [${a.done ? "x" : " "}] ${a.text}${a.owner ? ` — **${a.owner}**` : ""}${a.due ? ` (due ${a.due})` : ""}`), "");
  if (m.transcript?.segments?.length) out.push("## Transcript", "", transcriptText(m), "");
  return out.join("\n");
}

// Public shape (drops internal fields)
export function view(m, { full = false } = {}) {
  const { nextSeq, ...rest } = m; // nextSeq: legacy field
  if (full) return rest;
  const { transcript, ...light } = rest;
  return { ...light, segmentCount: transcript?.segments?.length || 0 };
}

// Calendar details sent by the desktop app when it recognises the meeting.
export function cleanCalendar(c) {
  if (!c || typeof c !== "object") return null;
  const str = (v, n = 200) => (v == null ? "" : String(v).trim().slice(0, n));
  const out = {
    subject: str(c.subject),
    organizer: str(c.organizer, 120),
    attendees: Array.isArray(c.attendees) ? c.attendees.slice(0, 150).map((a) => str(a, 120)).filter(Boolean) : [],
    start: str(c.start, 40),
    end: str(c.end, 40),
    joinUrl: /^https:\/\//.test(c.joinUrl || "") ? str(c.joinUrl, 1000) : "",
    platform: str(c.platform, 30),
    detectedFrom: str(c.detectedFrom, 200),
  };
  return out.subject || out.platform ? out : null;
}
