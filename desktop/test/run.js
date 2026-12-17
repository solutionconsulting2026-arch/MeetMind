// End-to-end smoke test (Linux, Xvfb): fake mic, fake "Teams meeting" window, test calendar.
// Usage: MM_SERVER=http://localhost:3998 MM_ICS=http://localhost:3997/cal.ics xvfb-run electron test/run.js
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mm-e2e-"));
app.setPath("userData", path.join(tmp, "userData"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
fs.writeFileSync(path.join(app.getPath("userData"), "settings.json"), JSON.stringify({
  serverUrl: process.env.MM_SERVER, folder: path.join(tmp, "Recordings"), launchAtLogin: false, onDetect: "ask",
  calendar: { icsUrls: [process.env.MM_ICS], msClientId: "", msTenant: "organizations", msAccount: "" },
}));
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
process.argv.push("--hidden");

const { _test } = require("../main.js");
const out = process.env.MM_OUT || tmp;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const snap = async (win, name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, name), img.toPNG()); console.log("snap", name); };
const log = (...a) => console.log("[e2e]", ...a);

app.whenReady().then(async () => {
  try {
    await wait(4000);
    log("state", JSON.stringify({ user: _test.state().user?.username, cal: _test.state().calendar }));
    _test.showHome();
    await wait(2500);
    const home = BrowserWindow.getAllWindows().find((w) => w.getTitle() === "MeetMind" && !w.webContents.getURL().startsWith("http"));
    await snap(home, "1-today.png");

    // Simulate joining the Teams meeting: a window with a Teams meeting title.
    const fake = new BrowserWindow({ width: 400, height: 300, title: "Weekly pipeline review | Microsoft Teams" });
    fake.loadURL("data:text/html,<title>Weekly pipeline review | Microsoft Teams</title><h1>Teams</h1>");
    fake.on("page-title-updated", (e) => e.preventDefault());
    let prompt;
    for (let i = 0; i < 20 && !prompt; i++) {
      await wait(1000);
      prompt = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("prompt.html"));
    }
    log("detection", JSON.stringify(_test.state().detection));
    if (!prompt) throw new Error("no prompt shown");
    await wait(800);
    await snap(prompt, "2-prompt.png");
    await prompt.webContents.executeJavaScript('document.querySelector("#rec").click()');
    await wait(9000);
    const widget = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("widget.html"));
    log("recording", JSON.stringify(_test.state().recording));
    await snap(widget, "3-widget.png");
    await snap(home, "4-today-recording.png");
    await wait(4000);
    // Close the meeting window -> auto-stop after the grace period.
    fake.destroy();
    for (let i = 0; i < 50 && _test.state().recording; i++) await wait(1000);
    log("stopped", !_test.state().recording);
    await wait(5000);
    home.webContents.send("app:tab", "recordings");
    await wait(1500);
    await snap(home, "5-recordings.png");
    home.webContents.send("app:tab", "settings");
    await wait(2000);
    await snap(home, "6-settings.png");
    const lib = require("../src/library").list();
    log("library", JSON.stringify(lib.map((r) => ({ title: r.title, status: r.status, bytes: r.sizeBytes, cloudId: r.cloudId, dur: r.durationSec, cal: r.calendar?.organizer }))));
    console.log("E2E_DIR", tmp);
  } catch (e) {
    console.error("E2E FAILED", e);
  }
  app.quitting = true;
  app.exit(0);
});
