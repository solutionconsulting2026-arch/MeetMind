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

async function putChunk(id, seq, buf) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call(`/meetings/${id}/chunks/audio/${seq}`, { method: "PUT", body: buf, headers: { "Content-Type": "audio/webm" } });
    } catch (e) {
      if (e.status === 401 || e.status === 403 || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 15000)));
    }
  }
}

// Live upload during a recording: sequential queue, never blocks the recorder.
class LiveUpload {
  constructor(id) { Object.assign(this, { id, seq: 0, queue: [], busy: false, failed: null }); }
  push(buf) {
    if (this.failed) return;
    this.queue.push(buf);
    this.pump();
  }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.failed) {
        await putChunk(this.id, this.seq, this.queue[0]);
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
    const until = Date.now() + timeoutMs;
    while ((this.busy || this.queue.length) && !this.failed && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    if (this.queue.length && !this.failed) this.failed = new Error("upload timed out");
    return !this.failed;
  }
}

// Upload a finished local recording in 4 MB slices (works offline-first: run any time later).
async function uploadFile(file, { title, calendar, durationSec, replaceId, onProgress }) {
  if (replaceId) await deleteMeeting(replaceId);
  const m = await createMeeting({ title, calendar });
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, "r");
  try {
    const SLICE = 4 * 1024 * 1024;
    for (let seq = 0, pos = 0; pos < size; seq++, pos += SLICE) {
      const buf = Buffer.alloc(Math.min(SLICE, size - pos));
      fs.readSync(fd, buf, 0, buf.length, pos);
      await putChunk(m.id, seq, buf);
      onProgress?.(Math.min(1, (pos + buf.length) / size));
    }
  } finally {
    fs.closeSync(fd);
  }
  await finish(m.id, durationSec);
  return m;
}

const webUrl = (hash = "") => `${base()}/${hash}`;

module.exports = { PARTITION, me, createMeeting, finish, getMeeting, exportMd, LiveUpload, uploadFile, webUrl, call };
