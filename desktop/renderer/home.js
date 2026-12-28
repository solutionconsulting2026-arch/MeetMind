const $ = (s, el = document) => el.querySelector(s);
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fmt = (s) => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? `${h}:${String(m).padStart(2, "0")}` : m) + `:${String(x).padStart(2, "0")}`; };
const platPill = (p) => (p ? `<span class="pill ${esc(p.toLowerCase().split(" ").pop())}">${esc(p)}</span>` : "");

let STATE = {};
let tab = new URLSearchParams(location.search).get("tab") || "today";

// ------------------------------------------------------------ chrome
function show(t) {
  tab = t;
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.dataset.tab === t));
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== `tab-${t}`));
  ({ today: renderToday, recordings: renderRecordings, settings: renderSettings })[t]();
}
document.querySelectorAll("nav a").forEach((a) => (a.onclick = () => show(a.dataset.tab)));
$("#openWeb").onclick = () => mm.invoke("open:web");
mm.on("app:tab", show);

function renderChips() {
  const s = STATE;
  const chips = [
    s.user
      ? { cls: "ok", text: `MeetMind: ${s.user.name || s.user.username}`, go: () => mm.invoke("open:web") }
      : { cls: "warn", text: "MeetMind: sign in to sync", go: () => mm.invoke("open:web") },
    s.calendar?.connected
      ? { cls: s.calendar.lastError ? "warn" : "ok", text: s.calendar.lastError ? "Calendar: sync problem" : `Calendar: ${s.calendar.count} meetings this week`, go: () => show("settings") }
      : { cls: "warn", text: "Calendar: not connected", go: () => show("settings") },
    s.recording
      ? { cls: "live", text: `Recording ${fmt(s.recording.elapsed)}` }
      : s.detection?.active
        ? { cls: "live", text: `${s.detection.label} meeting detected` }
        : { cls: s.detection?.onDetect === "never" ? "" : "ok", text: s.detection?.onDetect === "never" ? "Detection off" : s.detection?.armed ? `Waiting to record “${s.detection.armed}”` : "Watching for meetings" },
  ];
  $("#chips").innerHTML = chips.map((c, i) => `<div class="chip ${c.cls}" data-i="${i}"><i></i>${esc(c.text)}</div>`).join("");
  $("#chips").querySelectorAll(".chip").forEach((el) => (el.onclick = () => chips[el.dataset.i].go?.()));
  $("#foot").innerHTML = `Recordings are saved to your computer${s.user ? " and synced to MeetMind" : ""}.<br>MeetMind keeps running in the tray.`;
}

// ------------------------------------------------------------ Today
async function renderToday() {
  const el = $("#tab-today");
  const events = await mm.invoke("calendar:list");
  const s = STATE;
  const now = Date.now();
  let hero;
  if (s.recording) {
    hero = `<div class="card now rec"><div class="ic">●</div><div class="t"><span class="muted">Recording · ${fmt(s.recording.elapsed)}</span><b>${esc(s.recording.title)}</b>
      ${s.recording.warnings?.length ? `<div class="warnbox">${esc(s.recording.warnings.at(-1))}</div>` : ""}</div>
      <button class="btn red" id="stopBtn">■ Stop recording</button></div>`;
  } else if (s.detection?.active) {
    hero = `<div class="card now"><div class="ic">◉</div><div class="t"><span class="muted">${esc(s.detection.label)} meeting in progress</span><b>${esc(s.detection.title || "Meeting")}</b>
      <span class="muted" style="font-size:12px">${esc(s.detection.evidence.join(" · "))}</span></div><button class="btn red" id="recBtn">● Record</button></div>`;
  } else {
    hero = `<div class="card now"><div class="ic">🎙</div><div class="t"><b>Ready</b><span class="muted">MeetMind will ${s.detection?.onDetect === "always" ? "record" : s.detection?.onDetect === "never" ? "not react to" : "offer to record"} your next Teams meeting.</span></div>
      <button class="btn" id="recBtn">● Record now</button></div>`;
  }
  const day = (d) => new Date(d).toDateString();
  const today = new Date().toDateString();
  const tomorrow = new Date(Date.now() + 864e5).toDateString();
  const groups = [
    ["Today", events.filter((e) => day(e.start) === today)],
    ["Tomorrow", events.filter((e) => day(e.start) === tomorrow)],
    ["Later this week", events.filter((e) => Date.parse(e.start) > Date.parse(tomorrow) + 864e5)],
  ];
  const row = (e) => {
    const live = Date.parse(e.start) - 5 * 60e3 <= now && now <= Date.parse(e.end);
    const past = Date.parse(e.end) < now;
    const dateLbl = day(e.start) !== today && day(e.start) !== tomorrow ? new Date(e.start).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) : "";
    return `<div class="ev ${live ? "live" : ""} ${past ? "past" : ""}">
      <div class="tm">${dateLbl ? `<small>${esc(dateLbl)}</small>` : ""}${time(e.start)}<small>${time(e.end)}</small></div>
      <div><div class="s">${esc(e.subject)} ${platPill(e.platform)}</div>
        <div class="d">${e.organizer ? `${esc(e.organizer)}` : ""}${e.attendees?.length ? ` · ${e.attendees.length} attendee${e.attendees.length > 1 ? "s" : ""}` : ""}</div></div>
      <div class="a">${past ? "" : `${e.joinUrl ? `<button class="btn sm primary" data-join="${esc(e.id)}" title="Opens the meeting and records it automatically">Join &amp; record</button>` : ""}
        <button class="btn sm" data-rec="${esc(e.id)}" ${s.recording ? "disabled" : ""}>Record</button>`}</div></div>`;
  };
  el.innerHTML = `<h1>Today</h1>${hero}
    ${!s.calendar?.connected ? `<div class="card empty" style="margin-top:18px"><b>Connect your calendar</b><p>See your Teams meetings here, get a reminder before each one, and have every recording named after the meeting automatically.</p><button class="btn primary" id="goCal">Connect calendar</button></div>`
      : groups.map(([name, list]) => (list.length ? `<h2>${name}</h2><div class="card list">${list.map(row).join("")}</div>` : name === "Today" ? `<h2>Today</h2><div class="card empty">No more meetings today.</div>` : "")).join("")}
    ${s.calendar?.lastError ? `<div class="warnbox">Calendar: ${esc(s.calendar.lastError)}</div>` : ""}`;
  $("#stopBtn")?.addEventListener("click", () => mm.invoke("record:stop"));
  $("#recBtn")?.addEventListener("click", () => mm.invoke("record:start", { title: s.detection?.active ? s.detection.title : "" }));
  $("#goCal")?.addEventListener("click", () => show("settings"));
  el.querySelectorAll("[data-join]").forEach((b) => (b.onclick = () => { mm.invoke("event:join", b.dataset.join); b.textContent = "Joining…"; }));
  el.querySelectorAll("[data-rec]").forEach((b) => (b.onclick = () => mm.invoke("record:start", { eventId: b.dataset.rec })));
}

// ------------------------------------------------------------ Recordings
const STATUS = {
  recording: ["live", "Recording"], saved: ["", "Saved"], uploading: ["warn", "Uploading"], uploaded: ["warn", "Transcribing"],
  ready: ["ok", "Transcript ready"], "upload-pending": ["warn", "Waiting to upload"], failed: ["err", "Failed"], empty: ["err", "Empty"],
};
async function renderRecordings() {
  const el = $("#tab-recordings");
  const items = await mm.invoke("library:list");
  const settings = await mm.invoke("settings:get");
  el.innerHTML = `<h1>Recordings</h1>
    <p class="muted">Saved in <a href="#" id="openRoot">${esc(settings.folder)}</a> — each meeting has its own folder with the audio, meeting details and (once ready) the transcript with action items.</p>
    ${items.length ? `<table><thead><tr><th>When</th><th>Meeting</th><th>Length</th><th>Status</th><th>Action items</th><th></th></tr></thead><tbody>
      ${items.map((r, i) => {
        const [cls, label] = STATUS[r.status] || ["", r.status];
        const open = (r.actionItems || []).filter((a) => !a.done).length;
        return `<tr><td>${new Date(r.createdAt).toLocaleDateString([], { day: "numeric", month: "short" })} ${time(r.createdAt)}</td>
          <td><b>${esc(r.title)}</b> ${platPill(r.platform)}${r.calendar?.organizer ? `<div class="muted" style="font-size:12px">${esc(r.calendar.organizer)}${r.calendar.attendees?.length ? ` · ${r.calendar.attendees.length} attendees` : ""}</div>` : ""}</td>
          <td>${r.durationSec ? fmt(r.durationSec) : "—"}${r.screenBytes ? `<div class="muted" style="font-size:12px">🖥 ${(r.screenBytes / 1048576).toFixed(0)} MB screen</div>` : ""}</td>
          <td><span class="pill ${cls}" title="${esc(r.uploadError || r.cloudError || "")}">${esc(label)}</span></td>
          <td>${r.actionItems ? `${open} open` : "—"}</td>
          <td class="r">${r.cloudId ? `<button class="btn sm" data-web="${esc(r.cloudId)}">Open</button>` : ""}
            ${["upload-pending", "saved", "failed"].includes(r.status) && r.sizeBytes ? `<button class="btn sm" data-retry="${i}">${r.cloudId ? "Re-upload" : "Upload"}</button>` : ""}
            <button class="btn sm" data-dir="${i}">Folder</button></td></tr>`;
      }).join("")}</tbody></table>` : `<div class="card empty">No recordings yet. Join a Teams meeting — MeetMind will offer to record it.</div>`}`;
  $("#openRoot").onclick = (e) => { e.preventDefault(); mm.invoke("open:path", settings.folder); };
  el.querySelectorAll("[data-web]").forEach((b) => (b.onclick = () => mm.invoke("open:web", `#/m/${b.dataset.web}`)));
  el.querySelectorAll("[data-dir]").forEach((b) => (b.onclick = () => mm.invoke("open:path", items[b.dataset.dir].dir)));
  el.querySelectorAll("[data-retry]").forEach((b) => (b.onclick = async () => {
    b.disabled = true; b.textContent = "Uploading…";
    const r = await mm.invoke("upload:retry", items[b.dataset.retry].dir);
    if (r.error) alert(r.error);
    renderRecordings();
  }));
}

// ------------------------------------------------------------ Settings
async function renderSettings() {
  const el = $("#tab-settings");
  const s = await mm.invoke("settings:get");
  const st = STATE;
  let devices = [];
  try {
    await navigator.mediaDevices.getUserMedia({ audio: true }).then((x) => x.getTracks().forEach((t) => t.stop()));
    devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
  } catch { /* no permission yet */ }
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(label)}</option>`;
  el.innerHTML = `<h1>Settings</h1>
  <h2>MeetMind account</h2>
  <div class="card form">
    <label>Server<small>Where transcripts &amp; action items live</small></label>
    <div><input type="url" id="serverUrl" value="${esc(s.serverUrl)}"></div>
    <label>Account</label>
    <div class="inline">${st.user ? `<span class="pill ok">Signed in</span> ${esc(st.user.name || st.user.username)}` : `<span class="pill warn">Not signed in</span>`}
      <button class="btn sm" id="signIn">${st.user ? "Open MeetMind" : "Sign in"}</button></div>
    <label>Sync<small>Transcription needs the cloud</small></label>
    <div class="checks"><label><input type="checkbox" id="uploadToCloud" ${s.uploadToCloud ? "checked" : ""}> Upload recordings to MeetMind for transcript &amp; action items</label></div>
  </div>

  <h2>Calendar — Outlook / Teams</h2>
  <div class="card form">
    ${mm.platform === "win32" ? `<label>Outlook on this PC<small>Recommended — no setup, no IT</small></label>
    <div><div class="checks"><label><input type="checkbox" id="useOutlook" ${s.calendar.useOutlook !== false ? "checked" : ""}> Read meetings from the Outlook app on this computer</label></div>
      <div class="help">Uses the account Outlook is already signed in to. Works with <b>classic Outlook</b> (Microsoft 365 / Outlook 2016+). If you only use the <b>new Outlook</b> app, use the calendar link below.</div></div>` : ""}
    <label>Calendar link (ICS)<small>No IT approval</small></label>
    <div><textarea id="icsUrls" placeholder="https://outlook.office365.com/owa/calendar/…/calendar.ics">${esc(s.calendar.icsUrls.join("\n"))}</textarea>
      <div class="help">In Outlook on the web: <b>Settings → Calendar → Shared calendars → Publish a calendar</b> → choose your calendar and <b>Can view all details</b> → <b>Publish</b> → copy the <b>ICS</b> link and paste it here. One link per line.</div></div>
    <label>Microsoft 365 sign-in<small>Advanced — needs an Entra app ID (not required)</small></label>
    <div>
      <div class="inline">${s.msConnected ? `<span class="pill ok">Connected</span> ${esc(s.calendar.msAccount)} <button class="btn sm" id="msOff">Disconnect</button>` : `<input type="text" id="msClientId" placeholder="Application (client) ID" value="${esc(s.calendar.msClientId)}" style="flex:1">
        <select id="msTenant" style="width:auto">${opt("organizations", "Work / school", s.calendar.msTenant)}${opt("common", "Any account", s.calendar.msTenant)}</select>
        <button class="btn sm primary" id="msOn">Connect</button>`}</div>
      <div class="help">Ask IT (or do it yourself in <b>entra.microsoft.com → App registrations → New registration</b>): platform <b>Mobile and desktop applications</b>, redirect URI <code>http://localhost</code>, API permission <b>Microsoft Graph → Calendars.Read</b> (delegated). Paste the Application (client) ID above.</div>
      <div id="msErr" class="warnbox" hidden></div>
    </div>
    <label>Status</label>
    <div class="inline">${st.calendar?.connected ? `<span class="pill ${st.calendar.lastError ? "warn" : "ok"}">${st.calendar.lastError ? "Problem" : "Synced"}</span> ${st.calendar.count} meetings in the next 7 days ${st.calendar.lastError ? `<div class="warnbox">${esc(st.calendar.lastError)}</div>` : ""}${st.calendar.info ? `<div class="help">${esc(st.calendar.info)}</div>` : ""}` : `<span class="pill">Not connected</span>`}
      <button class="btn sm" id="syncNow">Sync now</button></div>
  </div>

  <h2>Meeting detection</h2>
  <div class="card form">
    <label>Watch for</label>
    <div class="checks">${[["teams", "Microsoft Teams"], ["zoom", "Zoom"], ["meet", "Google Meet"], ["webex", "Webex"]].map(([k, l]) => `<label><input type="checkbox" data-detect="${k}" ${s.detect[k] ? "checked" : ""}> ${l}</label>`).join("")}</div>
    <label>When a meeting starts</label>
    <div><select id="onDetect">${opt("ask", "Ask me with a pop-up", s.onDetect)}${opt("always", "Record automatically", s.onDetect)}${opt("never", "Do nothing", s.onDetect)}</select></div>
    <label>When the meeting ends</label>
    <div class="checks"><label><input type="checkbox" id="autoStop" ${s.autoStop ? "checked" : ""}> Stop recording automatically (30 s after the meeting window closes)</label></div>
    <label>Reminder</label>
    <div class="inline"><input type="number" id="remindBeforeMin" min="0" max="30" value="${s.remindBeforeMin}" style="width:80px"> minutes before a meeting with a join link (0 = off)</div>
  </div>

  <h2>Audio</h2>
  <div class="card form">
    <label>Your voice</label>
    <div class="inline"><label class="checks" style="padding:0"><label><input type="checkbox" id="includeMic" ${s.includeMic ? "checked" : ""}> Record my microphone</label></label>
      <select id="micDeviceId" style="flex:1">${opt("", "Default microphone", s.micDeviceId)}${devices.map((d) => opt(d.deviceId, d.label || "Microphone", s.micDeviceId)).join("")}</select></div>
    <label>Other participants<small>${mm.platform === "win32" ? "Captured from Windows system audio" : "Needs a loopback device on this OS"}</small></label>
    <div>${mm.platform === "win32" ? `<div class="help" style="margin-top:8px">✓ Everything you hear (Teams, Zoom, browser) is recorded via Windows system audio — works with headphones too.</div>`
      : `<select id="loopbackDeviceId">${opt("", "Auto-detect (BlackHole / Loopback)", s.loopbackDeviceId)}${devices.map((d) => opt(d.deviceId, d.label || "Input", s.loopbackDeviceId)).join("")}</select>
        <div class="help">macOS doesn't let apps record system audio directly. Install the free <b>BlackHole 2ch</b> driver, then in <b>Audio MIDI Setup</b> create a <b>Multi-Output Device</b> (your speakers/headphones + BlackHole) and select it as the output in Teams. MeetMind picks BlackHole up automatically.</div>`}</div>
  </div>

  <h2>Screen recording</h2>
  <div class="card form">
    <label>Record my screen<small>Slides, demos and shared docs</small></label>
    <div class="checks"><label><input type="checkbox" id="recordScreen" ${s.recordScreen ? "checked" : ""}> Record the screen alongside the audio</label></div>
    <label>Quality<small>Lower = smaller files</small></label>
    <div><select id="screenQuality">${opt("efficient", "Efficient — 720p · 5 fps · ~160 MB/hour (recommended)", s.screenQuality)}${opt("balanced", "Balanced — 1080p · 10 fps · ~340 MB/hour", s.screenQuality)}${opt("high", "High — native resolution · 15 fps · ~700 MB/hour", s.screenQuality)}</select>
      <div class="help">VP9 with a text-sharpening hint: slides and code stay crisp at a fraction of normal video size. MeetMind's own pop-ups are hidden from the recording.${mm.platform === "darwin" ? " macOS asks for <b>Screen Recording</b> permission the first time." : ""}</div></div>
    <label>Sync</label>
    <div class="checks"><label><input type="checkbox" id="uploadScreen" ${s.uploadScreen ? "checked" : ""}> Upload the screen recording to MeetMind (otherwise it stays on this computer)</label></div>
  </div>

  <h2>Storage &amp; startup</h2>
  <div class="card form">
    <label>Recordings folder</label>
    <div class="inline"><code style="flex:1">${esc(s.folder)}</code><button class="btn sm" id="chooseFolder">Change…</button></div>
    <label>Startup</label>
    <div class="checks"><label><input type="checkbox" id="launchAtLogin" ${s.launchAtLogin ? "checked" : ""}> Start MeetMind when I sign in to my computer</label></div>
  </div>
  <p class="saved" id="saved"></p>`;

  const save = async (patch) => {
    await mm.invoke("settings:save", patch);
    $("#saved").textContent = "Saved ✓";
    setTimeout(() => ($("#saved").textContent = ""), 1500);
  };
  $("#serverUrl").onchange = (e) => save({ serverUrl: e.target.value.trim() });
  $("#signIn").onclick = () => mm.invoke("open:web");
  for (const id of ["uploadToCloud", "autoStop", "includeMic", "launchAtLogin", "recordScreen", "uploadScreen"]) $(`#${id}`).onchange = (e) => save({ [id]: e.target.checked });
  $("#screenQuality").onchange = (e) => save({ screenQuality: e.target.value });
  $("#onDetect").onchange = (e) => save({ onDetect: e.target.value });
  $("#remindBeforeMin").onchange = (e) => save({ remindBeforeMin: Math.max(0, Number(e.target.value) || 0) });
  $("#micDeviceId").onchange = (e) => save({ micDeviceId: e.target.value });
  $("#loopbackDeviceId")?.addEventListener("change", (e) => save({ loopbackDeviceId: e.target.value }));
  el.querySelectorAll("[data-detect]").forEach((c) => (c.onchange = () => save({ detect: { ...s.detect, [c.dataset.detect]: c.checked } })));
  const uo = $("#useOutlook");
  if (uo) uo.onchange = (e) => save({ calendar: { ...s.calendar, useOutlook: e.target.checked } }).then(() => mm.invoke("calendar:sync")).then(() => setTimeout(renderSettings, 500));
  $("#icsUrls").onchange = (e) => save({ calendar: { ...s.calendar, icsUrls: e.target.value.split(/\s+/).map((x) => x.trim()).filter((x) => /^(https?|webcal):\/\//i.test(x)) } }).then(() => setTimeout(renderSettings, 2500));
  $("#syncNow").onclick = async () => { $("#syncNow").textContent = "Syncing…"; await mm.invoke("calendar:sync"); renderSettings(); };
  $("#chooseFolder").onclick = async () => { if (await mm.invoke("folder:choose")) renderSettings(); };
  $("#msOff")?.addEventListener("click", async () => { await mm.invoke("calendar:disconnectMs"); renderSettings(); });
  $("#msOn")?.addEventListener("click", async () => {
    await save({ calendar: { ...s.calendar, msClientId: $("#msClientId").value.trim(), msTenant: $("#msTenant").value } });
    $("#msOn").textContent = "Waiting for browser…";
    try { await mm.invoke("calendar:connectMs"); renderSettings(); }
    catch (e) { $("#msErr").hidden = false; $("#msErr").textContent = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""); $("#msOn").textContent = "Connect"; }
  });
}

// ------------------------------------------------------------ live updates
let lastKey = "";
mm.on("state:changed", (s) => {
  STATE = s;
  renderChips();
  // Re-render Today when something meaningful changes (not every timer tick).
  const key = JSON.stringify([!!s.recording, s.recording?.warnings?.length, s.detection?.active, s.detection?.title, s.calendar?.count, s.user?.id]);
  if (tab === "today") {
    if (key !== lastKey) renderToday();
    else if (s.recording) { const m = $("#tab-today .now .muted"); if (m) m.textContent = `Recording · ${fmt(s.recording.elapsed)}`; }
  }
  if (key !== lastKey && tab === "recordings") renderRecordings();
  lastKey = key;
});
mm.on("calendar:changed", () => tab === "today" && renderToday());

(async () => {
  STATE = await mm.invoke("state:get");
  renderChips();
  show(tab);
})();
