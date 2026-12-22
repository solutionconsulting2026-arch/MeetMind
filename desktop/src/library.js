// Local library: every recording is a folder in the MeetMind folder (default Documents/MeetMind):
//   2026-12-17 1030 - Weekly sync/
//     recording.webm   the audio, written live while recording
//     meeting.json     calendar details, cloud link, status
//     notes.md         transcript + action items, saved when MeetMind finishes processing
const fs = require("node:fs");
const path = require("node:path");
const settings = require("./settings");

const root = () => settings.load().folder;
const safe = (s) => String(s || "Meeting").replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Meeting";
const pad = (n) => String(n).padStart(2, "0");

function createSession(title, meta) {
  const d = new Date();
  const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())} - ${safe(title)}`;
  let dir = path.join(root(), name);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(root(), `${name} (${i})`);
  fs.mkdirSync(dir, { recursive: true });
  writeMeta(dir, { title, createdAt: d.toISOString(), status: "recording", ...meta });
  return dir;
}
const metaFile = (dir) => path.join(dir, "meeting.json");
const readMeta = (dir) => { try { return JSON.parse(fs.readFileSync(metaFile(dir), "utf8")); } catch { return null; } };
function writeMeta(dir, patch) {
  const next = { ...(readMeta(dir) || {}), ...patch, updatedAt: new Date().toISOString() };
  fs.writeFileSync(metaFile(dir), JSON.stringify(next, null, 2));
  return next;
}
function list() {
  if (!fs.existsSync(root())) return [];
  return fs.readdirSync(root(), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const dir = path.join(root(), d.name);
      const meta = readMeta(dir);
      if (!meta) return null;
      const rec = path.join(dir, "recording.webm");
      const scr = path.join(dir, "screen.webm");
      return {
        dir, ...meta,
        sizeBytes: fs.existsSync(rec) ? fs.statSync(rec).size : 0,
        screenBytes: fs.existsSync(scr) ? fs.statSync(scr).size : 0,
        hasNotes: fs.existsSync(path.join(dir, "notes.md")),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

module.exports = { createSession, readMeta, writeMeta, list, root };
