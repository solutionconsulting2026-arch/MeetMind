// Checks that the embedded MeetMind web window can capture the screen (Record button).
// Usage: MM_SERVER=http://localhost:3998 xvfb-run electron test/capture-web.js
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mm-cap-"));
app.setPath("userData", path.join(tmp, "userData"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "settings.json"), JSON.stringify({ serverUrl: process.env.MM_SERVER, folder: path.join(tmp, "R"), launchAtLogin: false, onDetect: "never" }));
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
process.argv.push("--hidden");
require("../main.js");
app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 2500));
  const w = new BrowserWindow({ show: false, webPreferences: { partition: "persist:meetmind", contextIsolation: true, sandbox: true } });
  await w.loadURL(process.env.MM_SERVER);
  const r = await w.webContents.executeJavaScript(`navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 5, max: 5 }, width: { max: 1280 } }, audio: true })
    .then((s) => { const v = s.getVideoTracks()[0]; const out = "OK video=" + !!v + " " + JSON.stringify(v && v.getSettings()); s.getTracks().forEach((t) => t.stop()); return out; })
    .catch((e) => "FAIL " + e.name + ": " + e.message)`);
  console.log("[capture-web]", r);
  app.quitting = true;
  app.exit(r.startsWith("OK") ? 0 : 1);
});
