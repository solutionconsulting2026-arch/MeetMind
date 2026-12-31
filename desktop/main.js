// MeetMind desktop: lives in the system tray, notices Teams/Zoom/Meet/Webex meetings,
// offers to record, saves the recording locally and syncs it to MeetMind for the
// transcript and action items.
const {
  app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, dialog, session, desktopCapturer, nativeImage, screen, systemPreferences, powerMonitor,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const settings = require("./src/settings");
const detect = require("./src/detect");
const calendar = require("./src/calendar");
const cloud = require("./src/cloud");
const library = require("./src/library");

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId("com.meetmind.desktop");

const asset = (f) => path.join(__dirname, "assets", f);
const page = (f) => path.join(__dirname, "renderer", f);
const preload = path.join(__dirname, "preload.js");
const startHidden = process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAsHidden;

let tray, homeWin, webWin, captureWin, promptWin, widgetWin;
let rec = null; // current recording
let user = null; // signed-in MeetMind user
let lastScan = { active: false, evidence: [] };
const det = { on: 0, off: 0, promptedKeys: new Set(), armed: null };
const reminded = new Set();
const watching = new Set();

// ---------------------------------------------------------------- windows
function localWindow(opts) {
  return new BrowserWindow({ show: false, ...opts, webPreferences: { preload, contextIsolation: true, sandbox: true, ...opts.webPreferences } });
}

function showHome(tab) {
  if (!homeWin || homeWin.isDestroyed()) {
    homeWin = localWindow({ width: 980, height: 720, minWidth: 760, minHeight: 520, title: "MeetMind", icon: asset("icon.png"), autoHideMenuBar: true });
    homeWin.loadFile(page("home.html"), { query: tab ? { tab } : {} });
    homeWin.once("ready-to-show", () => homeWin.show());
    homeWin.on("close", (e) => { if (!app.quitting) { e.preventDefault(); homeWin.hide(); } });
  } else {
    if (tab) homeWin.webContents.send("app:tab", tab);
    homeWin.show();
    homeWin.focus();
  }
}

// The MeetMind web app (transcripts, action items, Ask Claude, team) in its own window.
function showWeb(hash = "") {
  const url = cloud.webUrl(hash);
  if (!webWin || webWin.isDestroyed()) {
    webWin = new BrowserWindow({
      width: 1280, height: 820, title: "MeetMind", icon: asset("icon.png"), autoHideMenuBar: true,
      webPreferences: { partition: cloud.PARTITION, contextIsolation: true, sandbox: true },
    });
    webWin.webContents.setWindowOpenHandler(({ url: u }) => { shell.openExternal(u); return { action: "deny" }; });
    webWin.on("close", (e) => { if (!app.quitting) { e.preventDefault(); webWin.hide(); refreshUser(); } });
    webWin.webContents.on("did-navigate-in-page", () => refreshUser());
    webWin.loadURL(url);
  } else {
    webWin.loadURL(url);
    webWin.show();
    webWin.focus();
  }
}

function ensureCaptureWindow() {
  if (captureWin && !captureWin.isDestroyed()) return captureWin;
  captureWin = localWindow({ width: 200, height: 100, skipTaskbar: true, webPreferences: { backgroundThrottling: false } });
  captureWin.loadFile(page("capture.html"));
  return captureWin;
}

function cornerBounds(w, h, margin = 16) {
  const { workArea } = screen.getPrimaryDisplay();
  return { x: workArea.x + workArea.width - w - margin, y: workArea.y + workArea.height - h - margin, width: w, height: h };
}

function showPrompt(info) {
  if (promptWin && !promptWin.isDestroyed()) promptWin.close();
  promptWin = localWindow({ ...cornerBounds(400, 214), frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, transparent: true, focusable: true });
  promptWin.setAlwaysOnTop(true, "screen-saver");
  promptWin.setContentProtection(true); // keep MeetMind's own pop-ups out of screen recordings
  promptWin.loadFile(page("prompt.html"));
  promptWin.once("ready-to-show", () => { promptWin.webContents.send("prompt:info", info); promptWin.showInactive(); });
  const win = promptWin;
  setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 120000);
  promptWin.info = info;
}

function showWidget() {
  if (widgetWin && !widgetWin.isDestroyed()) return widgetWin.showInactive();
  const { workArea } = screen.getPrimaryDisplay();
  widgetWin = localWindow({
    x: workArea.x + Math.round(workArea.width / 2 - 190), y: workArea.y + 12, width: 380, height: 58,
    frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, transparent: true, focusable: true,
  });
  widgetWin.setAlwaysOnTop(true, "screen-saver");
  widgetWin.setContentProtection(true);
  widgetWin.loadFile(page("widget.html"));
  widgetWin.once("ready-to-show", () => widgetWin.showInactive());
}

// ---------------------------------------------------------------- recording
function pushState() {
  const s = publicState();
  homeWin?.webContents.send("state:changed", s);
  if (widgetWin && !widgetWin.isDestroyed()) widgetWin.webContents.send("widget:state", s.recording);
  updateTray();
}

function publicState() {
  return {
    recording: rec && {
      title: rec.title, platform: rec.platform, startedAt: rec.startedAt, elapsed: Math.round((Date.now() - rec.startedAt) / 1000),
      level: rec.level || 0, muted: rec.muted, warnings: rec.warnings, cloud: rec.live ? (rec.live.failed ? "offline" : "live") : "local",
      endingIn: rec.endingIn ?? null, dir: rec.dir, starting: rec.starting, screen: Boolean(rec.vbytes),
    },
    user,
    server: settings.load().serverUrl,
    calendar: calendar.status(),
    detection: { ...lastScan, onDetect: settings.load().onDetect, armed: det.armed?.subject || null },
    platform: process.platform,
  };
}

async function startRecording({ title, calendar: cal, platform, trigger = "manual" }) {
  if (rec) return { error: "Already recording" };
  if (process.platform === "darwin") await systemPreferences.askForMediaAccess("microphone").catch(() => {});
  title = title || cal?.subject || `${platform || "Meeting"} ${new Date().toLocaleString()}`;
  const dir = library.createSession(title, { calendar: cal || null, platform: platform || cal?.platform || "", trigger });
  rec = {
    title, calendar: cal || null, platform: platform || cal?.platform || "", trigger, dir, startedAt: Date.now(),
    file: fs.createWriteStream(path.join(dir, "recording.webm")), bytes: 0, vfile: null, vbytes: 0, warnings: [], muted: false, starting: true,
  };
  showWidget();
  pushState();
  const s = settings.load();
  if (s.uploadToCloud) {
    try {
      user = await cloud.me();
      if (user) {
        const m = await cloud.createMeeting({ title, calendar: rec.calendar || (rec.platform ? { subject: title, platform: rec.platform } : null) });
        rec.cloudId = m.id;
        rec.live = new cloud.LiveUpload(m.id);
        if (s.recordScreen && s.uploadScreen) rec.vlive = new cloud.LiveUpload(m.id, "video");
        library.writeMeta(dir, { cloudId: m.id, cloudUrl: cloud.webUrl(`#/m/${m.id}`) });
      }
    } catch (e) {
      rec.warnings.push(`Cloud unavailable — saving locally, will sync later (${e.message}).`);
    }
  }
  ensureCaptureWindow().webContents.send("capture:start", {
    includeMic: s.includeMic, micDeviceId: s.micDeviceId, loopbackDeviceId: s.loopbackDeviceId,
    screen: s.recordScreen, screenQuality: s.screenQuality,
  });
  return { ok: true };
}

function stopRecording(reason = "") {
  if (!rec || rec.stopping) return;
  rec.stopping = true;
  rec.stopReason = reason;
  captureWin?.webContents.send("capture:stop");
  rec.stopTimer = setTimeout(() => onCaptureStopped(), 15000); // safety net
}

async function onCaptureStopped() {
  if (!rec || rec.finalizing) return;
  const r = rec;
  r.finalizing = true;
  clearTimeout(r.stopTimer);
  rec = null;
  if (widgetWin && !widgetWin.isDestroyed()) widgetWin.close();
  await new Promise((res) => r.file.end(res));
  if (r.vfile) await new Promise((res) => r.vfile.end(res));
  const durationSec = Math.round((Date.now() - r.startedAt) / 1000);
  library.writeMeta(r.dir, { status: "saved", durationSec, endedAt: new Date().toISOString(), stopReason: r.stopReason || "", screenBytes: r.vbytes });
  pushState();
  if (r.bytes < 2000) {
    // Nothing captured: drop the placeholder meeting created in the cloud at start,
    // otherwise it lingers as "recording" and later shows as failed.
    if (r.cloudId) cloud.deleteMeeting(r.cloudId);
    library.writeMeta(r.dir, { status: "empty", cloudId: null, cloudUrl: null });
    return notify("Recording was empty", r.stopReason ? `No audio was captured (${r.stopReason}).` : "No audio was captured — check the microphone and the meeting's audio device in Settings.");
  }
  notify(`Saved: ${r.title}`, r.stopReason ? `${r.stopReason} — ${fmt(durationSec)} recorded.` : `${fmt(durationSec)} recorded. Transcribing…`, () => shell.openPath(r.dir));

  if (!settings.load().uploadToCloud) return;
  try {
    if (r.live && (await r.live.drain())) {
      await finishScreenUpload(r);
      await cloud.finish(r.cloudId, durationSec);
      library.writeMeta(r.dir, { status: "uploaded" });
      watchCloud(r.dir, r.cloudId);
    } else {
      await syncFolder(r.dir, { replaceId: r.cloudId });
    }
  } catch (e) {
    queueUpload(r.dir, e);
  }
  pushState();
}

// Screen video must reach the server before "finish" indexes it. If the live upload
// dropped out, resume from the last byte the server has.
async function finishScreenUpload(r) {
  if (!r.vlive || !r.vbytes) return;
  try {
    if (await r.vlive.drain(180000)) return;
    await cloud.uploadSlices(r.cloudId, path.join(r.dir, "screen.webm"), "video", { fromByte: r.vlive.sentBytes, fromSeq: r.vlive.seq });
  } catch (e) {
    r.warnings.push(`Screen recording kept locally only (${e.message}).`);
    library.writeMeta(r.dir, { screenUploadError: e.message });
  }
}

async function syncFolder(dir, { replaceId } = {}) {
  const meta = library.readMeta(dir);
  if (!(await cloud.me())) throw new Error("Not signed in to MeetMind");
  library.writeMeta(dir, { status: "uploading" });
  pushState();
  const m = await cloud.uploadFile(path.join(dir, "recording.webm"), {
    title: meta.title, calendar: meta.calendar || (meta.platform ? { subject: meta.title, platform: meta.platform } : null), durationSec: meta.durationSec, replaceId,
    videoFile: settings.load().uploadScreen ? path.join(dir, "screen.webm") : null,
  });
  library.writeMeta(dir, { status: "uploaded", cloudId: m.id, cloudUrl: cloud.webUrl(`#/m/${m.id}`), uploadError: null });
  const s = settings.load();
  settings.save({ pendingUploads: s.pendingUploads.filter((d) => d !== dir) });
  watchCloud(dir, m.id);
  return m;
}

function queueUpload(dir, err) {
  const s = settings.load();
  if (!s.pendingUploads.includes(dir)) settings.save({ pendingUploads: [...s.pendingUploads, dir] });
  library.writeMeta(dir, { status: "upload-pending", uploadError: err.message });
  pushState();
}

async function retryPending() {
  for (const dir of [...settings.load().pendingUploads]) {
    if (!fs.existsSync(path.join(dir, "recording.webm"))) {
      settings.save({ pendingUploads: settings.load().pendingUploads.filter((d) => d !== dir) });
      continue;
    }
    try {
      await syncFolder(dir, { replaceId: library.readMeta(dir)?.cloudId });
    } catch (e) {
      library.writeMeta(dir, { uploadError: e.message });
      if (/signed in/.test(e.message)) break;
    }
  }
  pushState();
}

// Wait for MeetMind to transcribe, then save notes.md (transcript + action items) next to the recording.
async function watchCloud(dir, id) {
  if (watching.has(id)) return;
  watching.add(id);
  try {
    for (let i = 0; i < 180; i++) {
      await new Promise((r) => setTimeout(r, i < 6 ? 10000 : 20000));
      let m;
      try { m = await cloud.getMeeting(id); } catch { continue; }
      if (m.status === "ready") {
        fs.writeFileSync(path.join(dir, "notes.md"), await cloud.exportMd(id));
        const open = (m.actionItems || []).filter((a) => !a.done).length;
        library.writeMeta(dir, { status: "ready", actionItems: m.actionItems || [], segmentCount: m.transcript?.segments?.length || 0 });
        notify(`Transcript ready: ${m.title}`, open ? `${open} action item${open > 1 ? "s" : ""} found. Click to review.` : "Click to review the transcript.", () => showWeb(`#/m/${id}`));
        break;
      }
      if (m.status === "failed") {
        library.writeMeta(dir, { status: "failed", cloudError: m.error });
        notify(`Transcription failed: ${m.title}`, m.error || "", () => showWeb(`#/m/${id}`));
        break;
      }
    }
  } finally {
    watching.delete(id);
    pushState();
  }
}

// ---------------------------------------------------------------- detection
const POLL_MS = 4000;
async function detectLoop() {
  try {
    const s = settings.load();
    lastScan = await detect.scan(s.detect, calendar.current());
    if (lastScan.active) {
      det.on++;
      det.off = 0;
      if (rec?.endingIn != null) { rec.endingIn = null; }
      if (det.on === 2 && !rec) onMeetingStart(lastScan);
    } else {
      det.off++;
      det.on = 0;
      // Meeting window closed / mic released: stop recordings that detection started.
      if (rec && rec.trigger !== "manual" && s.autoStop && !rec.stopping) {
        const graceSec = 30 - Math.round((det.off * POLL_MS) / 1000);
        rec.endingIn = Math.max(0, graceSec);
        if (graceSec <= 0) stopRecording("Meeting ended");
      }
    }
  } catch (e) {
    console.error("[detect]", e);
  }
  pushState();
  setTimeout(detectLoop, POLL_MS);
}

function onMeetingStart(scan) {
  const s = settings.load();
  const ev = calendar.identify(scan);
  const key = ev?.id || `${scan.platform}:${scan.title}`;
  const info = {
    key,
    title: ev?.subject || scan.title || `${scan.label} meeting`,
    platform: scan.label,
    calendar: ev
      ? { ...ev, detectedFrom: scan.evidence.join("; ") }
      : { subject: scan.title || `${scan.label} meeting`, platform: scan.label, detectedFrom: scan.evidence.join("; ") },
    evidence: scan.evidence,
  };
  const armed = det.armed && (!ev || det.armed.id === ev.id);
  if (armed || s.onDetect === "always") {
    det.armed = null;
    startRecording({ ...info, trigger: "auto" });
    notify(`Recording: ${info.title}`, "MeetMind started recording this meeting. Click the red bar to stop.");
  } else if (s.onDetect === "ask" && !det.promptedKeys.has(key)) {
    det.promptedKeys.add(key);
    showPrompt(info);
  }
}

// Calendar reminders: "starts in 1 min — Join & record".
function reminderLoop() {
  const s = settings.load();
  if (!s.remindBeforeMin || rec) return;
  const now = Date.now();
  for (const ev of calendar.list()) {
    const t = Date.parse(ev.start) - now;
    // Every timed meeting gets a reminder, with or without a join link.
    if (reminded.has(ev.id) || t > s.remindBeforeMin * 60e3 || t < -3 * 60e3) continue;
    if (Date.parse(ev.end) - Date.parse(ev.start) >= 20 * 3600e3) continue; // all-day style blocks
    reminded.add(ev.id);
    showReminder(ev, t);
    break; // one pop-up at a time; the next one comes on the following tick
  }
}

// Reminders use MeetMind's own always-on-top pop-up: Windows notifications are hidden by
// Focus Assist / Do not disturb (e.g. while presenting), which made them arrive late or never.
function showReminder(ev, msUntil) {
  const when = msUntil > 30e3 ? `Starts in ${Math.max(1, Math.round(msUntil / 60e3))} min` : msUntil > -30e3 ? "Starting now" : "Started";
  showPrompt({
    mode: "reminder", key: ev.id, when, title: ev.subject, platform: ev.platform || "Meeting", calendar: ev, hasLink: Boolean(ev.joinUrl),
  });
  if (process.platform === "win32") promptWin?.flashFrame?.(true);
}
function joinAndRecord(ev) {
  det.armed = ev;
  det.promptedKeys.add(ev.id);
  shell.openExternal(ev.joinUrl);
  pushState();
}

async function refreshCalendar() {
  try { await calendar.sync(); } catch (e) { console.error("[calendar]", e.message); }
  // Mirror the schedule to the web app so Home shows today's meetings on any device.
  if (user && calendar.status().connected) cloud.pushCalendar(calendar.list()).catch((e) => console.error("[calendar push]", e.message));
  updateTray();
  homeWin?.webContents.send("calendar:changed");
}

let signInNudged = false;
async function refreshUser() {
  const before = user?.id;
  let reachable = true;
  try { user = await cloud.me(); } catch { reachable = false; /* offline */ }
  if (user && user.id !== before) retryPending();
  // Signed out (e.g. after the server address changed): recordings would pile up unsynced.
  if (reachable && !user && !signInNudged && settings.load().uploadToCloud) {
    signInNudged = true;
    notify("Sign in to MeetMind", "You are signed out, so recordings stay on this PC. Click to sign in.", () => showWeb());
  }
  if (user) signInNudged = false;
  pushState();
}

// ---------------------------------------------------------------- tray
const icons = {};
function trayIcon(kind) {
  if (!icons[kind]) {
    const img = nativeImage.createFromPath(asset(kind === "rec" ? "tray-rec.png" : "tray.png"));
    icons[kind] = img.resize({ width: 18, height: 18 });
  }
  return icons[kind];
}
function updateTray() {
  if (!tray) return;
  tray.setImage(trayIcon(rec ? "rec" : "idle"));
  tray.setToolTip(rec ? `MeetMind — recording “${rec.title}”` : "MeetMind — watching for meetings");
  const now = Date.now();
  const today = calendar.list().filter((e) => Date.parse(e.end) > now && new Date(e.start).toDateString() === new Date().toDateString()).slice(0, 8);
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: rec ? `● Recording “${rec.title}” — ${fmt((now - rec.startedAt) / 1000)}` : lastScan.active ? `${lastScan.label} meeting detected` : "Watching for meetings", enabled: false },
    rec ? { label: "Stop recording", click: () => stopRecording() } : { label: "Record now", click: () => startRecording({ title: lastScan.active ? calendar.identify(lastScan)?.subject || lastScan.title : "", platform: lastScan.label }) },
    { type: "separator" },
    { label: today.length ? "Today" : "No more meetings today", enabled: false },
    ...today.map((e) => ({
      label: `${time(e.start)}  ${e.subject.slice(0, 40)}${e.platform ? `  · ${e.platform}` : ""}`,
      submenu: [
        ...(e.joinUrl ? [{ label: "Join & record", click: () => joinAndRecord(e) }] : []),
        { label: "Record now", enabled: !rec, click: () => startRecording({ title: e.subject, calendar: e, trigger: "manual" }) },
      ],
    })),
    { type: "separator" },
    { label: "When a meeting starts", submenu: ["ask", "always", "never"].map((v) => ({
      label: { ask: "Ask me", always: "Record automatically", never: "Do nothing" }[v], type: "radio", checked: settings.load().onDetect === v,
      click: () => { settings.save({ onDetect: v }); pushState(); },
    })) },
    { label: "Open MeetMind (transcripts & action items)", click: () => showWeb() },
    { label: "Today, recordings & settings…", click: () => showHome() },
    { label: "Open recordings folder", click: () => { fs.mkdirSync(library.root(), { recursive: true }); shell.openPath(library.root()); } },
    { type: "separator" },
    { label: "Quit MeetMind", click: () => { app.quitting = true; if (rec) stopRecording("App closed"); setTimeout(() => app.quit(), rec ? 3000 : 0); } },
  ]));
}

// ---------------------------------------------------------------- helpers
function fmt(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: asset("icon.png"), silent: false });
  if (onClick) n.on("click", onClick);
  n.show();
}
function applyLoginItem() {
  if (process.platform === "linux") return;
  app.setLoginItemSettings({ openAtLogin: settings.load().launchAtLogin, openAsHidden: true, args: ["--hidden"] });
}

// ---------------------------------------------------------------- IPC
ipcMain.on("capture:chunk", (_e, data) => {
  if (!rec) return;
  const buf = Buffer.from(data);
  rec.bytes += buf.length;
  rec.file.write(buf);
  rec.live?.push(buf);
});
ipcMain.on("capture:vchunk", (_e, data) => {
  if (!rec) return;
  const buf = Buffer.from(data);
  rec.vfile ||= fs.createWriteStream(path.join(rec.dir, "screen.webm"));
  rec.vbytes += buf.length;
  rec.vfile.write(buf);
  rec.vlive?.push(buf);
});
ipcMain.on("capture:level", (_e, v) => { if (rec) rec.level = v; });
ipcMain.on("capture:started", (_e, info) => {
  if (!rec) return;
  rec.starting = false;
  rec.sources = info;
  pushState();
});
ipcMain.on("capture:warning", (_e, msg) => { if (rec) { rec.warnings.push(msg); pushState(); } });
ipcMain.on("capture:error", (_e, msg) => {
  notify("Couldn't start recording", msg);
  if (rec) { rec.stopReason = msg; onCaptureStopped(); }
});
ipcMain.on("capture:stopped", () => onCaptureStopped());
ipcMain.on("widget:stop", () => stopRecording());
ipcMain.on("widget:keep", () => { if (rec) { rec.trigger = "manual"; rec.endingIn = null; pushState(); } });
ipcMain.on("widget:mute", () => { if (rec) { rec.muted = !rec.muted; captureWin?.webContents.send("capture:mute", rec.muted); pushState(); } });
ipcMain.on("widget:open", () => showHome());
ipcMain.on("prompt:answer", (e, { record, always, action }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const info = win?.info;
  if (always) settings.save({ onDetect: "always" });
  if (info?.mode === "reminder") {
    const ev = info.calendar;
    if (action === "join" && ev?.joinUrl) joinAndRecord(ev);
    else if (action === "arm" && ev) { det.armed = ev; det.promptedKeys.add(ev.id); pushState(); }
    else if (action === "record" && ev) startRecording({ title: ev.subject, calendar: ev, platform: ev.platform, trigger: "prompt" });
  } else if (record && info) startRecording({ title: info.title, calendar: info.calendar, platform: info.platform, trigger: "prompt" });
  win?.close();
});

ipcMain.handle("state:get", () => publicState());
ipcMain.handle("calendar:list", () => calendar.list());
ipcMain.handle("calendar:sync", async () => { await refreshCalendar(); return calendar.status(); });
ipcMain.handle("calendar:connectMs", async () => { await calendar.connectMicrosoft(); await refreshCalendar(); return calendar.status(); });
ipcMain.handle("calendar:disconnectMs", async () => { calendar.disconnectMicrosoft(); await refreshCalendar(); return calendar.status(); });
ipcMain.handle("library:list", () => library.list());
ipcMain.handle("record:start", (_e, { eventId, title } = {}) => {
  const ev = eventId && calendar.list().find((x) => x.id === eventId);
  return startRecording(ev ? { title: ev.subject, calendar: ev } : { title, platform: lastScan.active ? lastScan.label : "" });
});
ipcMain.handle("record:stop", () => stopRecording());
ipcMain.handle("event:join", (_e, id) => { const ev = calendar.list().find((x) => x.id === id); if (ev) joinAndRecord(ev); });
ipcMain.handle("settings:get", () => ({ ...settings.load(), msConnected: Boolean(settings.secret("msRefresh")) }));
ipcMain.handle("settings:save", async (_e, patch) => {
  const before = settings.load();
  const next = settings.save(patch);
  if ("launchAtLogin" in patch) applyLoginItem();
  if (patch.serverUrl && patch.serverUrl !== before.serverUrl) { webWin?.destroy(); webWin = null; refreshUser(); }
  if (patch.calendar) refreshCalendar();
  pushState();
  return next;
});
ipcMain.handle("folder:choose", async () => {
  const r = await dialog.showOpenDialog(homeWin, { properties: ["openDirectory", "createDirectory"], defaultPath: settings.load().folder });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.save({ folder: r.filePaths[0] });
  return r.filePaths[0];
});
ipcMain.handle("open:path", (_e, p) => shell.openPath(p));
ipcMain.handle("open:web", (_e, hash) => showWeb(hash || ""));
ipcMain.handle("upload:retry", async (_e, dir) => {
  try { await syncFolder(dir, { replaceId: library.readMeta(dir)?.cloudId }); return { ok: true }; } catch (e) { queueUpload(dir, e); return { error: e.message }; }
});

// ---------------------------------------------------------------- startup
app.on("second-instance", () => showHome());
app.on("activate", () => showHome());
app.on("window-all-closed", () => { /* keep running in the tray */ });
app.on("before-quit", () => { app.quitting = true; });

app.whenReady().then(async () => {
  // Local windows may use the mic; the capture window gets screen + system-audio loopback.
  // Screen + system-audio capture: the hidden recorder (default session) and the
  // embedded MeetMind web app (its own partition, so its Record button works too).
  const answerDisplayMedia = async (_req, cb) => {
    const [screenSrc] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
    cb(process.platform === "win32" ? { video: screenSrc, audio: "loopback" } : { video: screenSrc });
  };
  const allowMedia = (perm) => ["media", "display-capture", "notifications", "clipboard-sanitized-write"].includes(perm);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowMedia(perm)));
  session.defaultSession.setDisplayMediaRequestHandler(answerDisplayMedia);
  const webSes = session.fromPartition(cloud.PARTITION);
  const fromServer = (url) => { try { return new URL(url).origin === new URL(settings.load().serverUrl).origin; } catch { return false; } };
  webSes.setPermissionRequestHandler((wc, perm, cb) => cb(allowMedia(perm) && fromServer(wc.getURL())));
  webSes.setPermissionCheckHandler((_wc, perm, origin) => (allowMedia(perm) ? fromServer(origin) : true));
  webSes.setDisplayMediaRequestHandler((req, cb) => (fromServer(req.securityOrigin || req.frame?.url || "") ? answerDisplayMedia(req, cb) : cb({})));
  fs.mkdirSync(settings.load().folder, { recursive: true });
  applyLoginItem();

  tray = new Tray(trayIcon("idle"));
  tray.on("click", () => (process.platform === "win32" ? showHome() : tray.popUpContextMenu()));
  updateTray();
  ensureCaptureWindow();
  if (!startHidden) showHome();

  await refreshUser();
  await refreshCalendar();
  setInterval(refreshCalendar, 2 * 60e3);
  setInterval(refreshUser, 5 * 60e3);
  setInterval(reminderLoop, 10e3);
  // Timers stall while the PC sleeps: catch up as soon as it wakes or is unlocked.
  const catchUp = async () => { await refreshUser(); await refreshCalendar(); reminderLoop(); retryPending(); };
  powerMonitor.on("resume", () => setTimeout(catchUp, 5000));
  powerMonitor.on("unlock-screen", () => setTimeout(catchUp, 2000));
  setInterval(() => { if (rec) pushState(); }, 1000);
  setInterval(retryPending, 10 * 60e3);
  retryPending();
  detectLoop();
});

module.exports = { _test: { onMeetingStart, startRecording, stopRecording, showPrompt, showWidget, showHome, showWeb, state: () => publicState(), det } };
