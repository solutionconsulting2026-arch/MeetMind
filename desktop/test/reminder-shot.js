// Renders the calendar reminder pop-up (Xvfb). Usage: MM_OUT=dir xvfb-run electron test/reminder-shot.js
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mm-rem-"));
app.setPath("userData", path.join(tmp, "userData"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "settings.json"), JSON.stringify({ serverUrl: "http://127.0.0.1:9", folder: path.join(tmp, "Rec"), launchAtLogin: false, uploadToCloud: false }));
process.argv.push("--hidden");
const { _test } = require("../main.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  await wait(2500);
  const start = new Date(Date.now() + 2 * 60e3), end = new Date(Date.now() + 32 * 60e3);
  for (const [name, link] of [["reminder-link.png", "https://teams.microsoft.com/meet/123?p=x"], ["reminder-nolink.png", ""]]) {
    _test.showPrompt({ mode: "reminder", key: name, when: "Starts in 2 min", title: "Weekly pipeline review", platform: link ? "Teams" : "Meeting",
      calendar: { id: name, subject: "Weekly pipeline review", start: start.toISOString(), end: end.toISOString(), organizer: "Demo Organizer", attendees: ["a", "b", "c"], joinUrl: link }, hasLink: Boolean(link) });
    await wait(2000);
    const win = BrowserWindow.getAllWindows().find((w) => w.info?.key === name);
    fs.writeFileSync(path.join(process.env.MM_OUT || tmp, name), (await win.webContents.capturePage()).toPNG());
    console.log("snap", name);
  }
  app.exit(0);
});
