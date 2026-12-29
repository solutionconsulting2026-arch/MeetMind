// Settings (userData/settings.json) and secrets (encrypted with the OS keychain via safeStorage).
const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const file = () => path.join(app.getPath("userData"), "settings.json");
const secretFile = () => path.join(app.getPath("userData"), "secrets.bin");

const DEFAULTS = {
  serverUrl: "https://meet-mind-rust.vercel.app",
  folder: "", // set on first run to Documents/MeetMind
  uploadToCloud: true,
  launchAtLogin: true,
  detect: { teams: true, zoom: true, meet: true, webex: true },
  onDetect: "ask", // ask | always | never
  autoStop: true,
  includeMic: true,
  recordScreen: true, // screen video alongside the audio
  screenQuality: "efficient", // efficient | balanced | high
  uploadScreen: true, // also sync the screen recording to MeetMind
  micDeviceId: "",
  loopbackDeviceId: "", // macOS: BlackHole / Loopback etc.
  remindBeforeMin: 1,
  calendar: { useOutlook: true, icsUrls: [], msClientId: "", msTenant: "organizations", msAccount: "" },
  pendingUploads: [], // local folders still to sync
};

let cache;
function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), "utf8"));
    cache = { ...DEFAULTS, ...raw, detect: { ...DEFAULTS.detect, ...raw.detect }, calendar: { ...DEFAULTS.calendar, ...raw.calendar } };
  } catch {
    cache = structuredClone(DEFAULTS);
  }
  // The app moved to a new Vercel account; carry installs that used the old address over.
  if (/^https:\/\/(meetmind-mocha-six|meetmind-aj1109)\.vercel\.app\/?$/.test(cache.serverUrl || "")) cache.serverUrl = DEFAULTS.serverUrl;
  if (!cache.folder) cache.folder = path.join(app.getPath("documents"), "MeetMind");
  return cache;
}
function save(patch = {}) {
  cache = { ...load(), ...patch };
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
  return cache;
}

function readSecrets() {
  try {
    const buf = fs.readFileSync(secretFile());
    return JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString());
  } catch {
    return {};
  }
}
function secret(name, value) {
  const all = readSecrets();
  if (value === undefined) return all[name];
  if (value === null) delete all[name];
  else all[name] = value;
  const text = JSON.stringify(all);
  fs.writeFileSync(secretFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text));
}

module.exports = { load, save, secret, DEFAULTS };
