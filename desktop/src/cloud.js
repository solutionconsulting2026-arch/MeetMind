// MeetMind cloud API client. Uses the same cookie session as the embedded MeetMind
// window, so signing in there signs in the desktop app too.
const { session } = require("electron");
const fs = require("node:fs");
const settings = require("./settings");

const PARTITION = "persist:meetmind";
const ses = () => session.fromPartition(PARTITION);
const base = () => settings.load().serverUrl.replace(/\/+$/, "");

async function call(path, opts = {}) {
  const r = await ses().fetch(`${base()}/api${path}`, {
    ...opts,
    headers: opts.json ? { "Content-Type": "application/json" } : opts.headers,
    body: opts.json ? JSON.stringify(opts.json) : opts.body,
  });
  if (!r.ok) {
    const msg = (await r.json().catch(() => ({}))).error || r.statusText;
    throw Object.assign(new Error(msg), { status: r.status });
  }
  return r.status === 204 ? null : r.json();
}

async function me() {
  try {
    return (await call("/me")).user;
  } catch (e) {
    if (e.status === 401) return null;
    throw e;
  }
}

const createMeeting = ({ title, calendar }) => call("/meetings", { method: "POST", json: { title, calendar, source: "desktop" } });
const finish = (id, durationSec) => call(`/meetings/${id}/finish`, { method: "POST", json: { durationSec } });
const getMeeting = (id) => call(`/meetings/${id}`);
const deleteMeeting = (id) => call(`/meetings/${id}`, { method: "DELETE" }).catch(() => {});
async function exportMd(id) {
  const r = await ses().fetch(`${base()}/api/meetings/${id}/export.md`);
  if (!r.ok) throw new Error(`export failed ${r.status}`);
  return r.text();
}

async function putChunk(id, seq, buf, kind = "audio") {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call(`/meetings/${id}/chunks/${kind}/${seq}`, { method: "PUT", body: buf, headers: { "Content-Type": `${kind}/webm` } });
    } catch (e) {
      if (e.status === 401 || e.status === 403 || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 15000)));
    }
  }
}

// Live upload during a recording: sequential queue, never blocks the recorder.
// The recorder hands over a piece every 5 s; pieces are batched into one upload per
// minute (or ~3.5 MB) because every upload is a metered storage write.
const BATCH_MS = 60000;
const BATCH_BYTES = 3.5 * 1024 * 1024;
class LiveUpload {
  constructor(id, kind = "audio") { Object.assign(this, { id, kind, seq: 0, sentBytes: 0, queue: [], busy: false, failed: null, pending: [], pendingBytes: 0, pendingSince: 0 }); }
  push(buf) {
    if (this.failed) return;
    if (!this.pending.length) this.pendingSince = Date.now();
    this.pending.push(buf);
    this.pendingBytes += buf.length;
    if (this.pendingBytes >= BATCH_BYTES || Date.now() - this.pendingSince >= BATCH_MS) this.flush();
  }
  flush() {
    if (!this.pending.length) return;
    this.queue.push(Buffer.concat(this.pending));
    this.pending = [];
    this.pendingBytes = 0;
    this.pump();
  }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.failed) {
        await putChunk(this.id, this.seq, this.queue[0], this.kind);
        this.sentBytes += this.queue[0].length;
        this.queue.shift();
        this.seq++;
      }
    } catch (e) {
      this.failed = e;
    } finally {
      this.busy = false;
    }
  }
  async drain(timeoutMs = 120000) {
    this.flush();
    const until = Date.now() + timeoutMs;
    while ((this.busy || this.queue.length) && !this.failed && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    if (this.queue.length && !this.failed) this.failed = new Error("upload timed out");
    return !this.failed;
  }
}

// Upload part of a local file in 4 MB slices (Vercel accepts request bodies up to 4.5 MB).
// fromByte/fromSeq resume where a live upload stopped: segments are byte ranges in order.
async function uploadSlices(id, file, kind, { fromByte = 0, fromSeq = 0, onProgress } = {}) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, "r");
  try {
    const SLICE = 4 * 1024 * 1024;
    for (let seq = fromSeq, pos = fromByte; pos < size; seq++, pos += SLICE) {
      const buf = Buffer.alloc(Math.min(SLICE, size - pos));
      fs.readSync(fd, buf, 0, buf.length, pos);
      await putChunk(id, seq, buf, kind);
      onProgress?.(Math.min(1, (pos + buf.length) / size));
    }
  } finally {
    fs.closeSync(fd);
  }
}

// Upload a finished local recording (works offline-first: run any time later).
async function uploadFile(file, { title, calendar, durationSec, replaceId, onProgress, videoFile }) {
  if (replaceId) await deleteMeeting(replaceId);
  const m = await createMeeting({ title, calendar });
  await uploadSlices(m.id, file, "audio", { onProgress });
  if (videoFile && fs.existsSync(videoFile)) await uploadSlices(m.id, videoFile, "video");
  await finish(m.id, durationSec);
  return m;
}

// Today's and the coming week's meetings, shown on the web app's Home screen.
const pushCalendar = (events) => call("/calendar", { method: "POST", json: { events } });

const webUrl = (hash = "") => `${base()}/${hash}`;

module.exports = { PARTITION, me, createMeeting, deleteMeeting, finish, getMeeting, exportMd, LiveUpload, uploadFile, uploadSlices, pushCalendar, webUrl, call };
