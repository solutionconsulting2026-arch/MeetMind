// MeetMind front-end: bot-less meeting recorder + meeting library.
const $ = (s, el = document) => el.querySelector(s);
const main = $("#main");
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (sec = 0) => {
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0"), ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};
const api = async (url, opts = {}) => {
  const r = await fetch(`/api${url}`, {
    ...opts,
    headers: opts.body && !(opts.body instanceof Blob) ? { "Content-Type": "application/json", ...opts.headers } : opts.headers,
    body: opts.body && !(opts.body instanceof Blob) && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body,
  });
  if (r.status === 401 && url !== "/auth/login") showLogin();
  if (!r.ok) { const data = await r.json().catch(() => ({})); throw Object.assign(new Error(data.error || r.statusText), { status: r.status, data }); }
  return r.status === 204 ? null : r.json();
};
let CONFIG = {};
let ME = null;
const isAdmin = () => ME?.role === "admin";
const canEdit = (m) => isAdmin() || m.ownerId === ME?.id;

// ---------------------------------------------------------------------------
// UI kit: icons, avatars, dates, toasts
// ---------------------------------------------------------------------------
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3"/>',
  check: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>',
  reply: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 5 5v6"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  rec: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.8 7L3 21l2-6A8 8 0 1 1 21 12z"/>',
  board: '<rect x="3" y="3" width="7" height="18" rx="1.5"/><rect x="14" y="3" width="7" height="11" rx="1.5"/>',
  rows: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  tick: '<path d="m5 12 5 5 9-10" stroke-width="3"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  screen: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  snooze: '<path d="M4 4h6l-6 7h6M14 10h6l-6 7h6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M13 6v12" stroke-dasharray="2 2"/>',
  bug: '<rect x="7" y="7" width="10" height="13" rx="5"/><path d="M12 7V4M9 4l1.5 3M15 4l-1.5 3M3 12h4M17 12h4M4 18l3-2M20 18l-3-2M4 6l3 2M20 6l-3 2"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.6 1.5A3.5 3.5 0 0 0 7 18z"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 4l-4 16"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-12 7"/>',
  rocket: '<path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 11l4 4M14 4c3 0 6 3 6 6l-7 7-6-6z"/><circle cx="15" cy="9" r="1.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
};
const icon = (name) => `<i data-i="${name}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg></i>`;
const paintIcons = (root = document) => root.querySelectorAll("i[data-i]:empty").forEach((el) => (el.outerHTML = icon(el.dataset.i)));
paintIcons();

const AV_COLORS = ["#4f46e5", "#7c3aed", "#0891b2", "#db2777", "#d97706", "#059669", "#2563eb", "#334155"];
const initials = (n = "?") => n.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
const avatar = (name = "", cls = "sm") => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `<span class="avatar ${cls}" title="${esc(name)}" style="background:${AV_COLORS[h % AV_COLORS.length]}">${esc(initials(name))}</span>`;
};

const localISO = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return localISO(d); };
const today = () => localISO();
function dueInfo(due, done) {
  if (!due) return { label: "", cls: "" };
  const t = today();
  const diff = Math.round((new Date(`${due}T12:00:00`) - new Date(`${t}T12:00:00`)) / 864e5);
  const label = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
    : diff > 1 && diff < 7 ? new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" })
    : new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return { label, cls: done ? "" : diff < 0 ? "over" : diff === 0 ? "today" : "", diff };
}
const timeOf = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const relDay = (iso) => {
  const d = localISO(new Date(iso)), t = today();
  if (d === t) return `Today ${timeOf(iso)}`;
  if (d === addDays(t, -1)) return `Yesterday ${timeOf(iso)}`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

function toast(msg, { undo, err } = {}) {
  const el = document.createElement("div");
  el.className = `toast ${err ? "err" : ""}`;
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button>Undo</button>` : ""}`;
  if (undo) el.querySelector("button").onclick = () => { undo(); el.remove(); };
  $("#toasts").append(el);
  setTimeout(() => el.remove(), undo ? 6000 : 3200);
}
const fail = (e) => toast(e.message || String(e), { err: true });


function showLogin() {
  $("#login").hidden = false;
  $("#lgUser").focus();
}
$("#loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("#lgErr").textContent = "";
  try {
    await api("/auth/login", { method: "POST", body: { username: $("#lgUser").value, password: $("#lgPass").value } });
    location.reload();
  } catch (err) { $("#lgErr").textContent = err.message; }
};
$("#logoutBtn").onclick = async () => {
  await api("/auth/logout", { method: "POST" }).catch(() => {});
  location.hash = "#/";
  location.reload();
};
let meetingsCache = [];
let recorder = null; // active Recorder

// ---------------------------------------------------------------------------
// Recorder: captures tab/screen audio (+ mic), records in 5s chunks and streams
// them to the server so nothing is lost if the browser crashes mid-meeting.
// ---------------------------------------------------------------------------
class ChunkUploader {
  constructor(meetingId, kind) {
    Object.assign(this, { meetingId, kind, seq: 0, queue: [], busy: false, failed: false });
  }
  push(blob) {
    if (!blob.size) return;
    this.queue.push(blob);
    this.pump().catch((e) => console.error("chunk upload failed", e));
  }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const blob = this.queue[0];
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await fetch(`/api/meetings/${this.meetingId}/chunks/${this.kind}/${this.seq}`, { method: "PUT", body: blob });
          if (r.status === 409) {
            const { expected } = await r.json();
            if (expected != null && expected > this.seq) { this.seq = expected; break; }
          }
          if (!r.ok) throw new Error(r.statusText);
          this.seq++;
          break;
        } catch (e) {
          if (attempt >= 8) { this.failed = true; this.busy = false; throw e; }
          await new Promise((res) => setTimeout(res, Math.min(1000 * 2 ** attempt, 15000)));
        }
      }
      this.queue.shift();
    }
    this.busy = false;
  }
  async drain() {
    while (this.busy || this.queue.length) {
      if (this.failed) throw new Error("Upload failed — check your connection. The recording so far is saved on the server.");
      if (!this.busy) await this.pump();
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

const pickType = (types) => types.find((t) => MediaRecorder.isTypeSupported(t)) || "";

// Screen-recording presets. Meetings are mostly static slides and faces, so a low
// frame rate with VP9 "detail" encoding keeps text sharp at a fraction of the size.
const QUALITY = {
  efficient: { w: 1280, h: 720, fps: 5, bps: 300_000 },
  balanced: { w: 1920, h: 1080, fps: 10, bps: 700_000 },
  high: { w: 3840, h: 2160, fps: 15, bps: 1_500_000 },
};
class Recorder {
  constructor({ title, mic, video, quality = "efficient", onLevel, onStatus, onStop }) {
    Object.assign(this, { title, wantMic: mic, wantVideo: video, q: QUALITY[quality] || QUALITY.efficient, onLevel, onStatus, onStop });
    this.recorders = [];
    this.streams = [];
  }

  async start() {
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: this.wantVideo
        ? { frameRate: { ideal: this.q.fps, max: this.q.fps }, width: { max: this.q.w }, height: { max: this.q.h } }
        : { frameRate: { ideal: 1, max: 5 }, width: { max: 640 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      systemAudio: "include",
      selfBrowserSurface: "exclude",
      surfaceSwitching: "include",
    });
    this.streams.push(display);
    const vTrack = display.getVideoTracks()[0];
    if (vTrack && this.wantVideo) vTrack.contentHint = "detail";
    const hasMeetingAudio = display.getAudioTracks().length > 0;

    let mic = null;
    if (this.wantMic) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        this.streams.push(mic);
      } catch {
        this.onStatus("Microphone blocked — recording meeting audio only.", true);
      }
    }
    if (!hasMeetingAudio && !mic) {
      this.cleanup();
      throw new Error("No audio to record. Re-share and tick “Share tab audio” / “Share system audio”, or allow the microphone.");
    }
    if (!hasMeetingAudio) this.onStatus("No meeting audio shared — only your microphone is being recorded.", true);

    // Mix meeting audio + mic into one track.
    this.ctx = new AudioContext();
    const dest = this.ctx.createMediaStreamDestination();
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 512;
    for (const s of [hasMeetingAudio ? new MediaStream(display.getAudioTracks()) : null, mic]) {
      if (!s) continue;
      const src = this.ctx.createMediaStreamSource(s);
      src.connect(dest);
      src.connect(analyser);
    }
    const buf = new Uint8Array(analyser.fftSize);
    const tick = () => {
      if (!this.ctx) return;
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      this.onLevel(Math.min(1, peak / 64));
      this.raf = requestAnimationFrame(tick);
    };
    tick();

    const meeting = await api("/meetings", { method: "POST", body: { title: this.title, hasVideo: this.wantVideo } });
    this.meetingId = meeting.id;

    const add = (kind, stream, mimeType, bits) => {
      const up = new ChunkUploader(meeting.id, kind);
      const rec = new MediaRecorder(stream, { mimeType, ...bits });
      rec.ondataavailable = (e) => up.push(e.data);
      rec.start(5000);
      this.recorders.push({ rec, up });
    };
    add("audio", dest.stream, pickType(["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]), { audioBitsPerSecond: 64000 });
    if (this.wantVideo) {
      const vStream = new MediaStream([...display.getVideoTracks(), ...dest.stream.getAudioTracks()]);
      add("video", vStream, pickType(["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]), {
        videoBitsPerSecond: this.q.bps, audioBitsPerSecond: 64000,
      });
    }

    // The meeting "ends" when the user stops sharing or closes the shared tab.
    display.getVideoTracks()[0].addEventListener("ended", () => this.stop());
    this.startedAt = Date.now();
    window.addEventListener("beforeunload", this.guard);
    return meeting;
  }

  guard = (e) => { e.preventDefault(); e.returnValue = ""; };

  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    const duration = (Date.now() - this.startedAt) / 1000;
    this.onStatus("Saving the last few seconds…");
    await Promise.all(this.recorders.map(({ rec }) => new Promise((res) => {
      if (rec.state === "inactive") return res();
      rec.addEventListener("stop", res, { once: true });
      rec.stop();
    })));
    this.cleanup();
    this.onStatus("Uploading…");
    await Promise.all(this.recorders.map(({ up }) => up.drain()));
    const m = await api(`/meetings/${this.meetingId}/finish`, { method: "POST", body: { durationSec: duration } });
    window.removeEventListener("beforeunload", this.guard);
    this.onStop(m);
  }

  cleanup() {
    cancelAnimationFrame(this.raf);
    this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    this.ctx?.close();
    this.ctx = null;
  }
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------
function renderRecorder() {
  main.replaceChildren($("#tpl-recorder").content.cloneNode(true));
  const root = $(".recorder"), btn = $("#recBtn"), label = $("#recLabel"), status = $("#recStatus");
  const setStatus = (t, err) => { status.textContent = t || ""; status.classList.toggle("err", !!err); };
  $("#sysInfo").innerHTML = [
    `Transcription: ${CONFIG.transcription}`,
    `Claude: ${CONFIG.claude ? CONFIG.model : "off"}`,
    `Storage: ${CONFIG.storage}`,
  ].map((t) => `<span class="pill">${esc(t)}</span>`).join("");
  if (!CONFIG.transcriptionReady) setStatus(CONFIG.transcription === "deepgram" ? "DEEPGRAM_API_KEY is not set on the server — recordings will be saved, and transcribed once you add the key and click Re-run." : "Transcription is not configured on the server — recordings will be saved but not transcribed.", true);
  if (!navigator.mediaDevices?.getDisplayMedia) setStatus("This browser cannot capture meeting audio. Use Chrome or Edge on desktop.", true);

  $("#optVideo").checked = pref("recVideo") === "1";
  $("#optQuality").value = pref("recQuality") || "efficient";
  $("#qualityWrap").hidden = !$("#optVideo").checked;
  $("#optVideo").onchange = () => { pref("recVideo", $("#optVideo").checked ? "1" : "0"); $("#qualityWrap").hidden = !$("#optVideo").checked; };
  $("#optQuality").onchange = () => pref("recQuality", $("#optQuality").value);
  let timer;
  const syncUi = () => {
    const on = !!recorder && !recorder.stopping;
    $("#recCta").classList.toggle("live", on);
    $("#recCtaLabel").textContent = on ? "Recording" : "Record";
    root.classList.toggle("recording", on);
    label.textContent = on ? "Stop & process" : "Start recording";
    clearInterval(timer);
    if (on) timer = setInterval(() => ($("#timer").textContent = fmt((Date.now() - recorder.startedAt) / 1000)), 500);
  };
  if (recorder) { syncUi(); setStatus("Recording in progress."); }

  btn.onclick = async () => {
    if (recorder) { btn.disabled = true; await recorder.stop(); return; }
    setStatus("");
    const r = new Recorder({
      title: $("#recTitle").value,
      mic: $("#optMic").checked,
      video: $("#optVideo").checked,
      quality: $("#optQuality").value,
      onLevel: (v) => { const bar = $("#meterBar"); if (bar) bar.style.width = `${v * 100}%`; },
      onStatus: (t, err) => document.contains(status) && setStatus(t, err),
      onStop: async (m) => { recorder = null; clearInterval(timer); $("#recCta").classList.remove("live"); $("#recCtaLabel").textContent = "Record"; await refreshList(); location.hash = `#/m/${m.id}`; },
    });
    try {
      await r.start();
      recorder = r;
      syncUi();
      setStatus("Recording. It stops automatically when you stop sharing.");
      refreshList();
    } catch (e) {
      r.cleanup();
      if (e.name === "NotSupportedError" || /not supported/i.test(e.message))
        setStatus(navigator.userAgent.includes("Electron")
          ? "This MeetMind desktop window can't capture yet — update the desktop app, or use its tray menu › Record (records automatically with screen)."
          : "This browser can't capture meetings. Use Chrome or Edge on a computer.", true);
      else if (e.name !== "NotAllowedError") setStatus(e.message, true);
    }
  };
}

const spName = (m, label) => m.speakerNames?.[label] || m.summary?.speakers?.find((x) => x.label === label)?.name || label;
const segText = (m, s) => (s.speaker ? spName(m, s.speaker) : "");

async function renderMeeting(id) {
  let m;
  try { m = await api(`/meetings/${id}`); } catch { main.innerHTML = `<p class="empty">Meeting not found.</p>`; return; }
  const busy = ["recording", "transcribing", "summarizing"].includes(m.status);
  const s = m.summary;
  const media = m.media.video ? `<video id="player" controls preload="metadata" playsinline src="/api/meetings/${m.id}/media/video"></video>
      <div class="muted small" style="margin-top:6px">${icon("screen")} Screen recording${m.videoBytes ? ` · ${(m.videoBytes / 1048576).toFixed(1)} MB` : ""}${m.media.audio ? ` · <a href="/api/meetings/${m.id}/media/audio" target="_blank">audio only</a>` : ""}</div>`
    : m.media.audio ? `<audio id="player" controls preload="metadata" src="/api/meetings/${m.id}/media/audio"></audio>` : "";
  main.innerHTML = `
    <div class="crumbs"><a href="#/meetings">← Meetings</a></div>
    <div class="head">
      <div>
        <h1 contenteditable="${canEdit(m)}" spellcheck="false" id="title">${esc(m.title)}</h1>
        <div class="meta-line">${new Date(m.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · ${fmt(m.durationSec)} <span class="pill ${m.status}">${m.status}</span>
          · ${avatar(m.ownerName || "Administrator", "xs")} ${esc(m.ownerName || "Administrator")}${m.ownerId === ME?.id ? " (you)" : ""}
          ${canEdit(m) ? `<label class="switch share"><input type="checkbox" id="shareTgl" ${m.shared ? "checked" : ""}/><span></span>Shared with team</label>` : m.shared ? ` · <span class="pill">shared</span>` : ""}</div>
      </div>
      <div class="actions">
        <button class="btn" id="copyClaude" ${m.transcript ? "" : "disabled"}>Copy for Claude</button>
        <button class="btn" id="openClaude" ${m.transcript ? "" : "disabled"}>Open in Claude</button>
        <a class="btn" href="/api/meetings/${m.id}/export.md" ${m.transcript ? "" : "hidden"}>Export .md</a>
        ${canEdit(m) ? `<button class="btn" id="reprocess" ${busy ? "disabled" : ""}>Re-run</button>
        <button class="btn danger" id="del">Delete</button>` : ""}
      </div>
    </div>
    ${m.calendar ? `<div class="cal">${m.calendar.platform ? `<span class="pill plat">${esc(m.calendar.platform)}</span>` : ""}
      ${m.calendar.organizer ? `Organizer <b>${esc(m.calendar.organizer)}</b>` : ""}
      ${m.calendar.attendees?.length ? ` · ${m.calendar.attendees.length} attendee${m.calendar.attendees.length > 1 ? "s" : ""}: <span class="muted">${esc(m.calendar.attendees.slice(0, 8).join(", "))}${m.calendar.attendees.length > 8 ? "…" : ""}</span>` : ""}
      ${m.calendar.joinUrl ? ` · <a href="${esc(m.calendar.joinUrl)}" target="_blank" rel="noopener">Join link</a>` : ""}</div>` : ""}
    ${busy ? `<div class="banner">${m.status === "recording" ? "Recording in progress…" : m.status === "transcribing" ? "Transcribing audio…" : "Claude is writing the notes…"}</div>` : ""}
    ${m.status === "failed" ? `<div class="banner err">${esc(m.error)}</div>` : ""}
    <div class="player">${media}</div>
    <div class="tabs">
      <button class="tab on" data-p="notes">Notes</button>
      <button class="tab" data-p="transcript">Transcript${m.transcript ? ` (${m.transcript.segments.length})` : ""}</button>
      <button class="tab" data-p="ask">${CONFIG.aiProvider === "groq" ? "Ask AI" : "Ask Claude"}</button>
    </div>
    <div class="pane" id="p-notes"><div class="card ai-box" id="aiBox"></div>${notesHtml(m)}</div>
    <div class="pane" id="p-transcript" hidden>
      <input class="input" id="tq" placeholder="Search transcript…" style="margin:14px 0" />
      <div id="segs"></div>
    </div>
    <div class="pane" id="p-ask" hidden>
      <div class="chat" id="chat"></div>
      <form class="ask" id="askForm"><input id="q" placeholder="${CONFIG.claude ? "e.g. What did we agree on pricing? Draft the follow-up email." : "Needs an AI key (admin: Team → AI notes) — or use Open in Claude / the connector"}" ${CONFIG.claude && m.transcript ? "" : "disabled"} /><button class="btn primary">Ask</button></form>
    </div>`;

  document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === t));
    document.querySelectorAll(".pane").forEach((p) => (p.hidden = p.id !== `p-${t.dataset.p}`));
  }));

  const player = $("#player");
  // MediaRecorder WebM has no duration header: probe once so the scrubber works.
  player?.addEventListener("loadedmetadata", function fix() {
    if (player.duration !== Infinity) return;
    player.removeEventListener("loadedmetadata", fix);
    player.currentTime = 1e101;
    player.addEventListener("durationchange", () => { player.currentTime = 0; }, { once: true });
  });
  const seek = (sec) => { if (player) { player.currentTime = sec; player.play(); } };
  main.querySelectorAll("[data-seek]").forEach((el) => (el.onclick = () => seek(Number(el.dataset.seek))));

  actionItemsUI($("#aiBox"), m, canEdit(m), refreshActionsBadge);

  // Transcript with search + follow-along highlight
  const drawSegs = (q = "") => {
    const segs = m.transcript?.segments || [];
    const rx = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") : null;
    $("#segs").innerHTML = segs.length
      ? segs.filter((x) => !rx || x.text.match(rx)).map((x) => `
        <div class="segl" data-start="${x.start}"><span class="ts" data-seek="${x.start}">${fmt(x.start)}</span>
        <span class="sp">${esc(segText(m, x))}</span><span class="tx">${rx ? esc(x.text).replace(rx, (w) => `<mark>${w}</mark>`) : esc(x.text)}</span></div>`).join("")
      : `<p class="empty">No transcript yet.</p>`;
    $("#segs").querySelectorAll("[data-seek]").forEach((el) => (el.onclick = () => seek(Number(el.dataset.seek))));
  };
  drawSegs();
  $("#tq").oninput = (e) => drawSegs(e.target.value.trim());
  player?.addEventListener("timeupdate", () => {
    let current;
    document.querySelectorAll(".segl").forEach((el) => { el.classList.remove("now"); if (Number(el.dataset.start) <= player.currentTime) current = el; });
    current?.classList.add("now");
  });

  // Title rename
  const title = $("#title");
  title.onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), title.blur());
  title.onblur = async () => {
    if (title.textContent.trim() && title.textContent.trim() !== m.title) {
      await api(`/meetings/${m.id}`, { method: "PATCH", body: { title: title.textContent.trim() } });
      refreshList();
    }
  };

  const share = $("#shareTgl");
  if (share) share.onchange = async () => {
    await api(`/meetings/${m.id}`, { method: "PATCH", body: { shared: share.checked } });
    refreshList();
  };

  // Speaker rename
  if (canEdit(m)) main.querySelectorAll("[data-speaker]").forEach((el) => (el.onclick = async () => {
    const name = prompt(`Name for ${el.dataset.speaker}`, el.dataset.name || "");
    if (name == null) return;
    await api(`/meetings/${m.id}`, { method: "PATCH", body: { speakers: { [el.dataset.speaker]: name } } });
    renderMeeting(m.id);
  }));

  $("#copyClaude").onclick = async () => {
    const md = await (await fetch(`/api/meetings/${m.id}/export.md`)).text();
    await navigator.clipboard.writeText(`Here are the notes and transcript from my meeting "${m.title}". \n\n${md}`);
    $("#copyClaude").textContent = "Copied ✓";
  };
  $("#openClaude").onclick = () => {
    const head = `Meeting: ${m.title} (${new Date(m.createdAt).toDateString()})`;
    let brief;
    if (s) {
      brief = [head, "", s.summary, "", "Action items:", ...s.action_items.map((a) => `- ${a.task}${a.owner ? ` (${a.owner})` : ""}`), "",
        "Help me follow up on this meeting."].join("\n");
    } else {
      // No API key on the server: let Claude (your claude.ai plan) write the notes.
      const lines = m.transcript.segments.map((x) => `[${fmt(x.start)}] ${x.speaker ? `${segText(m, x)}: ` : ""}${x.text}`).join("\n");
      const budget = 6000;
      brief = `${head}\n\nWrite crisp meeting notes: summary, decisions, action items (owner, due date), open questions.${
        lines.length > budget ? " The transcript below is cut short; fetch the full one with the MeetMind connector (get_meeting) if it is connected." : ""
      }\n\n<transcript>\n${lines.slice(0, budget)}\n</transcript>`;
    }
    window.open(`https://claude.ai/new?q=${encodeURIComponent(brief)}`, "_blank");
  };
  if ($("#genNotes")) $("#genNotes").onclick = async () => {
    $("#genNotes").disabled = true;
    await api(`/meetings/${m.id}/reprocess`, { method: "POST", body: { step: "summary" } });
    renderMeeting(m.id);
  };
  if ($("#reprocess")) $("#reprocess").onclick = async () => {
    const step = m.transcript && confirm("Keep the transcript and only regenerate the AI notes?\n(Cancel = re-transcribe from audio)") ? "summary" : "all";
    await api(`/meetings/${m.id}/reprocess`, { method: "POST", body: { step } });
    renderMeeting(m.id);
  };
  if ($("#del")) $("#del").onclick = async () => {
    if (!confirm(`Delete "${m.title}" and its recording?`)) return;
    await api(`/meetings/${m.id}`, { method: "DELETE" });
    await refreshList();
    location.hash = "#/";
  };

  // Ask Claude (streamed)
  const history = [];
  $("#askForm").onsubmit = async (e) => {
    e.preventDefault();
    const q = $("#q").value.trim();
    if (!q) return;
    $("#q").value = "";
    const chat = $("#chat");
    chat.insertAdjacentHTML("beforeend", `<div class="msg user">${esc(q)}</div><div class="msg bot">…</div>`);
    const out = chat.lastElementChild;
    let answer = "";
    const r = await fetch(`/api/meetings/${m.id}/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, history }) });
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = block.match(/^event: (.*)$/m)?.[1], data = JSON.parse(block.match(/^data: (.*)$/m)?.[1] || "null");
        if (ev === "text") answer += data, (out.textContent = answer);
        if (ev === "error") out.textContent = `Error: ${data.message}`;
      }
    }
    history.push({ role: "user", content: q }, { role: "assistant", content: answer });
  };

  if (busy) setTimeout(() => location.hash === `#/m/${id}` && renderMeeting(id).then(refreshList), 4000);
}

function speakersCard(m) {
  const labels = [...new Set((m.transcript?.segments || []).map((x) => x.speaker).filter(Boolean))];
  if (!labels.length) return "";
  return `<div class="card" style="margin-top:16px"><h2>Speakers <span class="muted" style="text-transform:none;letter-spacing:0">(click to rename)</span></h2>
    <ul class="clean">${labels.map((l) => `<li><span class="topic" data-speaker="${esc(l)}" data-name="${esc(m.speakerNames?.[l] || "")}">${esc(spName(m, l))}</span>${spName(m, l) !== l ? ` <span class="muted">(${esc(l)})</span>` : ""}</li>`).join("")}</ul></div>`;
}

// Editable action items (checkbox, inline edit, add, delete) — saved with PATCH.
function actionItemsUI(box, m, editable, onChange) {
  let items = m.actionItems || (m.summary?.action_items || []).map((a, i) => ({ id: `c${i}`, text: a.task, owner: a.owner, due: a.due, done: false, source: "claude" }));
  const save = async () => {
    const r = await api(`/meetings/${m.id}`, { method: "PATCH", body: { actionItems: items } });
    m.actionItems = items = r.actionItems;
    draw();
    onChange?.();
  };
  const owners = () => [...new Set((m.transcript?.segments || []).map((x) => spName(m, x.speaker)).filter(Boolean))];
  const draw = () => {
    const open = items.filter((a) => !a.done).length;
    box.innerHTML = `<h2>Action items <span class="muted" style="text-transform:none;letter-spacing:0">${items.length ? `${open} open of ${items.length}` : ""}</span></h2>
      ${items.length ? "" : `<p class="muted">${m.transcript ? "None found yet — add one below." : "Action items appear here after transcription."}</p>`}
      ${items.map((a) => `<div class="ai ${a.done ? "done" : ""}" data-id="${a.id}">
        <input type="checkbox" ${a.done ? "checked" : ""} ${editable ? "" : "disabled"} />
        <div class="ai-t"><span class="txt" ${editable ? 'contenteditable="true"' : ""}>${esc(a.text)}</span>
          <div class="d">${a.owner ? `<b class="own" ${editable ? 'contenteditable="true"' : ""}>${esc(a.owner)}</b>` : editable ? `<b class="own muted" contenteditable="true" data-ph="1">+ owner</b>` : "Unassigned"}
          ${a.due ? ` · due ${esc(a.due)}` : ""}${a.at != null ? ` · <span class="topic" data-seek="${a.at}">${fmt(a.at)}</span>` : ""}
          ${a.source === "auto" ? ` · <span class="muted" title="Found automatically in the transcript — edit or delete freely">auto</span>` : ""}
          ${a.taskId ? ` · <a class="tagx" href="#/tasks">${icon("check")} on task list</a>` : ""}</div></div>
        ${editable && !a.taskId && !a.done ? `<button class="btn sm mk" title="Add to someone's task list">${icon("arrow")}Task</button>` : ""}
        ${editable ? `<button class="x" title="Delete">×</button>` : ""}</div>`).join("")}
      ${editable && m.transcript ? `<form class="ai-add"><input placeholder="Add an action item…" /><input class="own-in" placeholder="Owner" list="ownerList" /><datalist id="ownerList">${owners().map((o) => `<option value="${esc(o)}">`).join("")}</datalist><button class="btn sm">Add</button></form>` : ""}`;
    box.querySelectorAll(".ai").forEach((row) => {
      const a = items.find((x) => x.id === row.dataset.id);
      row.querySelector("input").onchange = (e) => { a.done = e.target.checked; save(); };
      if (editable) {
        const txt = row.querySelector(".txt");
        txt.onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), txt.blur());
        txt.onblur = () => { const v = txt.textContent.trim(); if (v && v !== a.text) { a.text = v; a.source = "manual"; save(); } };
        const own = row.querySelector(".own");
        own.onfocus = () => { if (own.dataset.ph) own.textContent = ""; };
        own.onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), own.blur());
        own.onblur = () => { const v = own.textContent.trim(); if (v !== (a.owner || "")) { a.owner = v; save(); } else draw(); };
        row.querySelector(".x").onclick = () => { items = items.filter((x) => x !== a); save(); };
        const mk = row.querySelector(".mk");
        if (mk) mk.onclick = async () => {
          try {
            const t = await api(`/meetings/${m.id}/action-items/${a.id}/task`, { method: "POST", body: {} });
            a.taskId = t.id;
            m.actionItems = items;
            toast(`Added to ${t.assigneeId === ME.id ? "your" : `${t.assigneeName}'s`} tasks`);
            refreshCounts();
            draw();
          } catch (e) { fail(e); }
        };
      }
      row.querySelectorAll("[data-seek]").forEach((el) => (el.onclick = () => { const p = $("#player"); if (p) { p.currentTime = Number(el.dataset.seek); p.play(); } }));
    });
    const add = box.querySelector(".ai-add");
    if (add) add.onsubmit = (e) => {
      e.preventDefault();
      const [t, o] = add.querySelectorAll("input");
      if (!t.value.trim()) return;
      items = [...items, { id: `n${Date.now()}`, text: t.value.trim(), owner: o.value.trim(), due: "", done: false, source: "manual" }];
      save();
    };
  };
  draw();
}

function notesHtml(m) {
  const s = m.summary;
  if (!s) {
    if (m.transcript && CONFIG.claude && ["ready", "failed"].includes(m.status) && canEdit(m))
      return `<div class="empty"><p><b>Transcript ready, no AI notes yet.</b> This meeting was processed before AI notes were switched on (${esc(CONFIG.model)}).</p>
        <button class="btn primary" id="genNotes">${icon("spark")}Generate notes</button></div>${speakersCard(m)}`;
    if (m.transcript && !CONFIG.claude) return `<div class="empty"><p><b>Transcript ready.</b> ${isAdmin() ? `Switch on automatic notes for free under <a href="#/team">Team → AI notes</a> (Groq key), or get` : "Get"} the notes from Claude on your own Claude plan:</p>
      <ul class="clean"><li><b>Open in Claude</b> — starts a chat with this transcript and asks for notes.</li>
      <li><b>Copy for Claude</b> — copies the full transcript to paste into any Claude chat.</li>
      <li><b>Connect to Claude</b> (sidebar) — then just ask Claude “summarise my latest meeting”.</li></ul></div>${speakersCard(m)}`;
    return `<p class="empty">${m.status === "failed" ? "No notes." : "Notes will appear here when processing finishes."}</p>`;
  }
  const li = (arr) => (arr?.length ? `<ul class="clean">${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="muted">None.</p>`);
  return `
    <h2>Summary</h2><div class="summary">${esc(s.summary)}</div>
    <div class="grid">
      <div class="card"><h2>Decisions</h2>${li(s.decisions)}</div>
      <div class="card"><h2>Key points</h2>${li(s.key_points)}</div>
      <div class="card"><h2>Open questions</h2>${li(s.open_questions)}</div>
      <div class="card"><h2>Chapters</h2>${s.topics.length ? `<ul class="clean">${s.topics.map((t) => `<li><span class="topic" data-seek="${t.start_seconds}">${fmt(t.start_seconds)}</span> ${esc(t.title)}</li>`).join("")}</ul>` : `<p class="muted">—</p>`}</div>
      <div class="card"><h2>Speakers <span class="muted" style="text-transform:none;letter-spacing:0">(click to rename)</span></h2>${s.speakers.length ? `<ul class="clean">${s.speakers.map((sp) => `<li><span class="topic" data-speaker="${esc(sp.label)}" data-name="${esc(sp.name)}">${esc(sp.name || sp.label)}</span>${sp.name && sp.name !== sp.label ? ` <span class="muted">(${esc(sp.label)})</span>` : ""}</li>`).join("")}</ul>` : `<p class="muted">—</p>`}</div>
    </div>
    <p class="muted" style="font-size:12px;margin-top:16px">Notes by ${esc(s.model)} · sentiment: ${esc(s.sentiment)}</p>`;
}

// ---------------------------------------------------------------------------
// Sidebar, dialogs, routing
// ---------------------------------------------------------------------------
function dialog(html) {
  $("#dlgBody").innerHTML = html;
  $("#dlg").showModal();
}

$("#connectBtn").onclick = () => connectDialog();
function connectDialog(url) {
  const personal = url
    ? `<p class="ok">Your personal connector link — copy it now, it is shown only once:</p><pre class="copy">${esc(url)}</pre>`
    : ME?.builtIn
      ? `<p class="muted">The built-in admin account uses the <code>MCP_TOKEN</code> setting: <code>${esc(CONFIG.mcpUrl.replace("<your-token>", "MCP_TOKEN"))}</code></p>`
      : `<p><button class="btn primary" id="mkConn">${ME?.hasConnector ? "Create a new link (old one stops working)" : "Create my connector link"}</button></p>
         <p class="muted">Claude only sees meetings you can see: your own and those shared with the team.</p>`;
  url = url || CONFIG.mcpUrl;
  dialog(`<h1>Send meetings to Claude</h1>${personal}
    <p class="muted">MeetMind runs an MCP server. Connect it once and Claude can pull every meeting's notes and transcript on request — e.g. “summarise my latest meeting” or “what did I promise the client last week?”.</p>
    <h2>Claude.ai / Claude Desktop</h2>
    <p>Settings → Connectors → <b>Add custom connector</b>, URL:</p><pre>${esc(url)}</pre>
    <h2>Claude Code</h2>
    <pre>claude mcp add --transport http meetmind ${esc(url)}</pre>
    <h2>Tools exposed</h2>
    <p class="muted"><code>get_latest_meeting</code> · <code>list_meetings</code> · <code>get_meeting</code> · <code>search_transcripts</code> · <code>list_action_items</code></p>
    <p class="muted">The server must be reachable from the internet for claude.ai (set PUBLIC_URL; use a tunnel such as Cloudflare Tunnel or ngrok when running locally). ${CONFIG.webhooks ? `${CONFIG.webhooks} webhook(s) also receive every finished meeting.` : "Add WEBHOOK_URLS to also push every finished meeting to Slack, Teams, Zapier or n8n."}</p>`);
  const mk = $("#mkConn");
  if (mk) mk.onclick = async () => {
    const r = await api("/me/connector", { method: "POST" });
    ME.hasConnector = true;
    connectDialog(r.url);
  };
}

// ---- Team admin ------------------------------------------------------------
async function renderTeam(flash = "") {
  if (!isAdmin()) { main.innerHTML = `<p class="empty">Admins only.</p>`; return; }
  const [users, ai] = await Promise.all([api("/admin/users"), api("/admin/ai").catch(() => null)]);
  main.innerHTML = `
    <div class="head"><div><h1>Team &amp; users</h1>
      <div class="muted">Create an account for each teammate, then send them the app link, their username and the temporary password. They choose their own password at first sign-in.</div></div></div>
    ${flash}
    ${ai ? `<form class="card ai-card" id="aiForm">
      <div class="ai-h">${icon("spark")}<b>AI notes</b><span class="pill ${CONFIG.claude ? "ready" : "failed"}">${CONFIG.claude ? `on · ${esc(CONFIG.model)}` : "off"}</span>
        <span class="muted">Writes the summary, decisions and action items after every meeting, and answers the Ask box.</span></div>
      ${ai.claude ? `<p class="muted">Using Claude (ANTHROPIC_API_KEY). A Groq key is only used when that is not set.</p>` : ""}
      <div class="ai-row">
        <label class="field"><span>Groq API key <a href="https://console.groq.com/keys" target="_blank" rel="noopener">get one free</a></span>
          <input id="aiKey" value="${esc(ai.key)}" placeholder="gsk_…" autocomplete="off" ${ai.keyFromEnv ? "disabled" : ""} /></label>
        <label class="field"><span>Model</span><input id="aiModel" list="aiModels" value="${esc(ai.model)}" /><datalist id="aiModels">${ai.models.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></label>
        <button class="btn" type="button" id="aiTest">Test</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
      <div class="ai-row">
        <label class="field"><span>Deepgram API key (transcription) <a href="https://console.deepgram.com" target="_blank" rel="noopener">get one free</a>
          <span class="pill ${ai.dgReady ? "ready" : "failed"}">${ai.dgReady ? "on" : "off"}</span></span>
          <input id="dgKey" value="${esc(ai.dgKey)}" placeholder="Deepgram key" autocomplete="off" ${ai.dgFromEnv ? "disabled" : ""} /></label>
      </div>
      <div class="muted" id="aiMsg">Free Groq tier: long meetings are summarised in parts, so notes can take a minute. Transcripts are sent to Groq for processing.</div>
    </form>` : ""}
    <form class="card team-new" id="newUser">
      <label class="field"><span>Full name</span><input id="nuName" placeholder="Priya Sharma" required /></label>
      <label class="field"><span>Username</span><input id="nuUser" placeholder="priya" required /></label>
      <label class="field"><span>Role</span><select id="nuRole"><option value="member">Member</option><option value="admin">Admin</option></select></label>
      <button class="btn primary" type="submit">Create user</button>
    </form>
    <div class="status err" id="teamErr"></div>
    <table class="users">
      <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th>Claude</th><th></th></tr></thead>
      <tbody>
        <tr><td>Administrator</td><td>admin</td><td>admin</td><td><span class="pill ready">built-in</span></td><td>MCP_TOKEN</td><td class="muted">Password = APP_PASSWORD</td></tr>
        ${users.map((u) => `<tr data-id="${u.id}">
          <td>${esc(u.name)}${u.id === ME.id ? " (you)" : ""}</td><td>${esc(u.username)}</td><td>${u.role}</td>
          <td>${u.disabled ? `<span class="pill failed">disabled</span>` : u.mustChangePassword ? `<span class="pill recording">invited</span>` : `<span class="pill ready">active</span>`}</td>
          <td>${u.hasConnector ? "connected" : "—"}</td>
          <td class="row-actions">
            <button class="btn sm" data-a="reset">Reset password</button>
            <button class="btn sm" data-a="role">${u.role === "admin" ? "Make member" : "Make admin"}</button>
            <button class="btn sm" data-a="toggle">${u.disabled ? "Enable" : "Disable"}</button>
            <button class="btn sm danger" data-a="delete">Delete</button>
          </td></tr>`).join("")}
      </tbody>
    </table>`;
  const fail = (e) => ($("#teamErr").textContent = e.message);
  if ($("#aiForm")) {
    const msg = (t) => ($("#aiMsg").textContent = t);
    const save = () => api("/admin/ai", { method: "PUT", body: { key: $("#aiKey").value, model: $("#aiModel").value, dgKey: $("#dgKey").value } });
    $("#aiForm").onsubmit = async (e) => {
      e.preventDefault();
      try { await save(); CONFIG = await api("/config"); renderTeam(`<div class="banner ok">AI notes saved${CONFIG.claude ? ` — using ${esc(CONFIG.model)}` : ""}. New meetings get notes automatically; press “Re-run” on older ones.</div>`); }
      catch (err) { msg(err.message); }
    };
    $("#aiTest").onclick = async () => {
      msg("Testing…");
      try { await save(); const r = await api("/admin/ai/test", { method: "POST" }); $("#aiModel").value = r.model; CONFIG = await api("/config");
        const pill = $("#aiForm .pill"); pill.className = "pill ready"; pill.textContent = `on · ${CONFIG.model}`;
        msg(`Connected to Groq · ${r.model}${r.reply ? ` replied “${r.reply}”` : ""}. AI notes are on.`); }
      catch (err) { msg(err.message); }
    };
  }
  const credBox = (title, u, pw) => `<div class="banner cred"><b>${title}</b> Share these with ${esc(u.name)} — the password is shown only once.
    <pre class="copy">App:      ${esc(location.origin)}
Username: ${esc(u.username)}
Password: ${esc(pw)}</pre></div>`;
  $("#newUser").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/admin/users", { method: "POST", body: { name: $("#nuName").value, username: $("#nuUser").value, role: $("#nuRole").value } });
      renderTeam(credBox("User created.", r.user, r.password));
    } catch (err) { fail(err); }
  };
  main.querySelectorAll("tr[data-id] button").forEach((b) => (b.onclick = async () => {
    const id = b.closest("tr").dataset.id;
    const u = users.find((x) => x.id === id);
    try {
      if (b.dataset.a === "reset") {
        if (!confirm(`Reset ${u.name}'s password? They will be signed out.`)) return;
        const r = await api(`/admin/users/${id}`, { method: "PATCH", body: { resetPassword: true } });
        return renderTeam(credBox("Password reset.", r.user, r.password));
      }
      if (b.dataset.a === "role") await api(`/admin/users/${id}`, { method: "PATCH", body: { role: u.role === "admin" ? "member" : "admin" } });
      if (b.dataset.a === "toggle") await api(`/admin/users/${id}`, { method: "PATCH", body: { disabled: !u.disabled } });
      if (b.dataset.a === "delete") {
        if (!confirm(`Delete ${u.name}'s account? Their meetings stay and remain visible to admins.`)) return;
        await api(`/admin/users/${id}`, { method: "DELETE" });
      }
      renderTeam();
    } catch (err) { fail(err); }
  }));
}

// ---- All action items --------------------------------------------------------
async function refreshActionsBadge() {
  try {
    const all = await api("/action-items");
    $("#actionsCount").textContent = all.filter((a) => !a.done).length || "";
    return all;
  } catch { return []; }
}
async function renderActions() {
  const all = await refreshActionsBadge();
  const filter = sessionStorage.getItem("aiFilter") || "open";
  const rows = all.filter((a) => (filter === "all" ? true : filter === "done" ? a.done : !a.done));
  const byMeeting = new Map();
  for (const a of rows) {
    if (!byMeeting.has(a.meetingId)) byMeeting.set(a.meetingId, []);
    byMeeting.get(a.meetingId).push(a);
  }
  main.innerHTML = `
    <div class="head"><div><h1>Action items</h1><div class="muted">Every follow-up from your meetings in one place.</div></div>
      <div class="seg">${["open", "done", "all"].map((f) => `<button class="${f === filter ? "on" : ""}" data-f="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join("")}</div></div>
    ${rows.length ? [...byMeeting.values()].map((list) => `
      <div class="card" style="margin-top:16px"><h2 style="margin-top:0"><a href="#/m/${list[0].meetingId}">${esc(list[0].meetingTitle)}</a>
        <span class="muted" style="text-transform:none;letter-spacing:0">· ${new Date(list[0].meetingAt).toLocaleDateString()}</span></h2>
        ${list.map((a) => `<div class="ai ${a.done ? "done" : ""}"><input type="checkbox" data-m="${a.meetingId}" data-id="${a.id}" ${a.done ? "checked" : ""} ${a.canEdit ? "" : "disabled"} />
          <div class="ai-t">${esc(a.text)}<div class="d">${a.owner ? `<b>${esc(a.owner)}</b>` : "Unassigned"}${a.due ? ` · due ${esc(a.due)}` : ""}</div></div></div>`).join("")}</div>`).join("")
      : `<p class="empty">${filter === "open" ? "Nothing open." : "No action items yet."}</p>`}`;
  main.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { sessionStorage.setItem("aiFilter", b.dataset.f); renderActions(); }));
  main.querySelectorAll("input[data-m]").forEach((cb) => (cb.onchange = async () => {
    const m = await api(`/meetings/${cb.dataset.m}`);
    const items = m.actionItems || (m.summary?.action_items || []).map((a, i) => ({ id: `c${i}`, text: a.task, owner: a.owner, due: a.due, done: false, source: "claude" }));
    const a = items.find((x) => x.id === cb.dataset.id);
    if (a) { a.done = cb.checked; await api(`/meetings/${m.id}`, { method: "PATCH", body: { actionItems: items } }); }
    renderActions();
  }));
}

// ---- My account ------------------------------------------------------------
function renderAccount() {
  main.innerHTML = `
    <div class="head"><div><h1>My account</h1><div class="muted">${esc(ME.name)} · ${esc(ME.username)} · ${ME.role}</div></div></div>
    ${ME.mustChangePassword ? `<div class="banner">Welcome! Please choose your own password to finish setting up your account.</div>` : ""}
    ${ME.builtIn ? `<div class="card"><p>This is the built-in admin account. Its password is the <code>APP_PASSWORD</code> setting in Vercel; change it there.</p>
      <p><a href="#/team">Manage team users →</a></p></div>` : `
    <form class="card narrow" id="pwForm">
      <h2 style="margin-top:0">Change password</h2>
      <label class="field"><span>Current password</span><input type="password" id="pwCur" autocomplete="current-password" required /></label>
      <label class="field"><span>New password (8+ characters)</span><input type="password" id="pwNew" autocomplete="new-password" minlength="8" required /></label>
      <label class="field"><span>Repeat new password</span><input type="password" id="pwNew2" autocomplete="new-password" minlength="8" required /></label>
      <button class="btn primary" type="submit">Save password</button>
      <div class="status" id="pwStatus"></div>
    </form>`}
    <h2>Claude connector</h2>
    <p class="muted">Connect Claude to your meetings.</p>
    <button class="btn" id="accConn">Connect to Claude</button>`;
  $("#accConn").onclick = () => connectDialog();
  const f = $("#pwForm");
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    if ($("#pwNew").value !== $("#pwNew2").value) return ($("#pwStatus").textContent = "The new passwords don't match.");
    try {
      const r = await api("/me/password", { method: "POST", body: { current: $("#pwCur").value, next: $("#pwNew").value } });
      ME = r.user;
      $("#pwStatus").textContent = "Password saved ✓";
      setTimeout(() => (location.hash = "#/"), 800);
    } catch (err) { $("#pwStatus").textContent = err.message; }
  };
}

$("#importBtn").onclick = () => {
  dialog(`<h1>Import</h1>
    <h2>Recording file</h2><p class="muted">Audio or video from Zoom, Teams, Meet, a phone…</p>
    <input type="file" id="impFile" accept="audio/*,video/*" /> <button type="button" class="btn primary" id="impFileBtn">Upload</button>
    <h2>Existing transcript</h2><p class="muted">Paste a .vtt / .srt / plain “Name: text” transcript — Claude writes the notes.</p>
    <input class="field" id="impTitle" placeholder="Title" style="width:100%;margin-bottom:8px;padding:9px;border:1px solid var(--line);border-radius:8px" />
    <textarea id="impText" placeholder="WEBVTT…"></textarea>
    <button type="button" class="btn primary" id="impTextBtn" style="margin-top:8px">Create notes</button>
    <div class="status" id="impStatus"></div>`);
  const go = (m) => { $("#dlg").close(); refreshList(); location.hash = `#/m/${m.id}`; };
  $("#impFileBtn").onclick = async () => {
    const f = $("#impFile").files[0];
    if (!f) return;
    $("#impStatus").textContent = "Uploading…";
    try {
      go(await api(`/import/media?title=${encodeURIComponent(f.name.replace(/\.[^.]+$/, ""))}`, { method: "POST", body: f, headers: { "Content-Type": f.type || "audio/webm" } }));
    } catch (e) { $("#impStatus").textContent = e.message; }
  };
  $("#impTextBtn").onclick = async () => {
    try {
      go(await api("/import/transcript", { method: "POST", body: { title: $("#impTitle").value, text: $("#impText").value } }));
    } catch (e) { $("#impStatus").textContent = e.message; }
  };
};

// ---------------------------------------------------------------------------
// Workspace data
// ---------------------------------------------------------------------------
let MEMBERS = [];
let tasksCache = [];
const memberById = (id) => MEMBERS.find((u) => u.id === id);

async function refreshList() {
  meetingsCache = await api("/meetings");
}
async function refreshCounts() {
  try {
    tasksCache = await api("/tasks?scope=mine");
    const open = tasksCache.filter((t) => t.status !== "done");
    const t = today();
    const tasksOpen = open.filter((x) => x.kind === "task");
    const overdue = tasksOpen.some((x) => x.due && x.due < t);
    $("#cntTasks").textContent = tasksOpen.length || "";
    $("#cntTasks").classList.toggle("hot", overdue);
    const fuDue = open.filter((x) => x.kind === "followup" && x.due && x.due <= t).length;
    $("#cntFollow").textContent = fuDue || "";
    $("#cntFollow").classList.toggle("hot", fuDue > 0);
  } catch { /* signed out */ }
}

// ---- Quick-add parsing: "Send deck to Acme @priya friday !high" -------------
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
function parseQuick(text) {
  let title = ` ${text} `;
  const out = {};
  const take = (rx, fn) => { title = title.replace(rx, (...m) => { fn(...m); return " "; }); };
  take(/\s@([\w.-]+)/, (_, who) => {
    const w = who.toLowerCase();
    const u = MEMBERS.find((x) => x.username === w || x.name.toLowerCase().split(/\s+/)[0] === w || x.name.toLowerCase().replace(/\s+/g, "") === w);
    if (u) { out.assigneeId = u.id; out.assigneeName = u.name; } else out.person = who;
  });
  take(/\s!(high|h|1|urgent|medium|med|m|2|low|l|3)\b/i, (_, p) => (out.priority = /^(h|1|high|urgent)$/i.test(p) ? "high" : /^(l|3|low)$/i.test(p) ? "low" : "medium"));
  take(/\s#(fu|follow-?up)\b/i, () => (out.kind = "followup"));
  take(/\s(today|tonight|eod)\b/i, () => (out.due = today()));
  take(/\s(tomorrow|tmr|tmrw)\b/i, () => (out.due = addDays(today(), 1)));
  take(/\snext week\b/i, () => (out.due = addDays(today(), 7)));
  take(/\sin (\d{1,2}) days?\b/i, (_, n) => (out.due = addDays(today(), Number(n))));
  take(/\s(\d{4}-\d{2}-\d{2})\b/, (_, d) => (out.due = d));
  take(/\s(?:on |by )?(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i, (_, d) => {
    const i = DAYS.findIndex((x) => x.startsWith(d.toLowerCase()));
    const n = new Date().getDay();
    out.due = addDays(today(), ((i - n + 7) % 7) || 7);
  });
  out.title = title.replace(/\s+/g, " ").trim();
  if (!out.kind && /^(follow[- ]?up|get back to|reply to|call|email|ping)\b/i.test(out.title)) out.kind = "followup";
  return out;
}

async function createTask(input, { quiet } = {}) {
  const t = await api("/tasks", { method: "POST", body: input });
  if (!quiet) toast(`${t.kind === "followup" ? "Follow-up" : "Task"} added${t.assigneeId !== ME.id ? ` for ${t.assigneeName}` : ""}`);
  refreshCounts();
  return t;
}
async function setTask(t, patch, { undoable } = {}) {
  const before = { ...t };
  const r = await api(`/tasks/${t.id}`, { method: "PATCH", body: patch });
  Object.assign(t, r);
  refreshCounts();
  if (undoable) toast(undoable, { undo: async () => { await api(`/tasks/${t.id}`, { method: "PATCH", body: { status: before.status, due: before.due } }); route(); } });
  return r;
}

// ---- Task row / card markup ----------------------------------------------------
function taskMeta(t, { showAssignee = true } = {}) {
  const d = dueInfo(t.due, t.status === "done");
  return [
    t.priority && t.priority !== "medium" ? `<span class="chip"><span class="prio ${t.priority}"></span>${t.priority}</span>` : "",
    d.label ? `<span class="chip ${d.cls}">${icon("cal")}${d.label}</span>` : "",
    t.kind === "followup" && t.person ? `<span class="chip">${icon("user")}${esc(t.person)}</span>` : "",
    t.meetingId ? `<a class="tagx" href="#/m/${t.meetingId}" onclick="event.stopPropagation()">${esc(t.meetingTitle || "Meeting")}</a>` : "",
    t.status === "doing" ? `<span class="pill" style="background:var(--blue-2);color:var(--blue)">In progress</span>` : "",
    showAssignee && t.assigneeId && t.assigneeId !== ME.id ? `<span class="chip">${avatar(t.assigneeName, "xs")}${esc(t.assigneeName.split(" ")[0])}</span>` : "",
  ].join("");
}
const tickBtn = (t) => `<button class="tick ${t.status === "done" ? "on" : ""}" data-tick="${t.id}" title="${t.status === "done" ? "Reopen" : "Mark done"}">${ICONS.tick ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round">${ICONS.tick}</svg>` : ""}</button>`;
const taskRow = (t, opts) => `<div class="trow ${t.status === "done" ? "done" : ""}" data-task="${t.id}">${tickBtn(t)}
  <div class="tt"><b>${esc(t.title)}</b><div class="meta">${taskMeta(t, opts)}</div></div></div>`;

function bindTaskRows(root, list, rerender) {
  root.querySelectorAll("[data-tick]").forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const t = list.find((x) => x.id === b.dataset.tick);
    const done = t.status !== "done";
    b.classList.toggle("on", done);
    b.closest(".trow")?.classList.toggle("done", done);
    try { await setTask(t, { status: done ? "done" : "todo" }, { undoable: done ? "Marked done" : "" }); setTimeout(rerender, done ? 350 : 0); } catch (err) { fail(err); }
  }));
  root.querySelectorAll("[data-task]").forEach((r) => (r.onclick = () => openTask(list.find((x) => x.id === r.dataset.task), rerender)));
}

// ---------------------------------------------------------------------------
// Task drawer (create / edit tasks and follow-ups)
// ---------------------------------------------------------------------------
function closeDrawer() { if ($("#drawer").hidden) return; $("#drawer").hidden = true; document.activeElement?.blur(); }
$("#drawer").onclick = (e) => e.target.id === "drawer" && closeDrawer();

function openTask(t, after) {
  const isNew = !t?.id;
  t = { kind: "task", status: "todo", priority: "medium", due: "", visibility: "team", assigneeId: ME.id, notes: "", ...t };
  const opt = (v, cur, label = v) => `<option value="${v}" ${v === cur ? "selected" : ""}>${label}</option>`;
  const box = $("#drawerBox");
  box.innerHTML = `
    <div class="drawer-h"><div class="seg" id="dKind">${["task", "followup"].map((k) => `<button type="button" data-k="${k}" class="${t.kind === k ? "on" : ""}">${icon(k === "task" ? "check" : "reply")}${k === "task" ? "Task" : "Follow-up"}</button>`).join("")}</div>
      <h3></h3><button class="icon-btn" id="dClose" title="Close (Esc)">${icon("x")}</button></div>
    <form class="drawer-b" id="dForm">
      <input class="input title-in" id="dTitle" placeholder="${t.kind === "followup" ? "e.g. Send revised pricing to Acme" : "What needs to get done?"}" value="${esc(t.title || "")}" required />
      <div class="fu-only two" ${t.kind === "followup" ? "" : "hidden"}>
        <label class="field"><span>With whom</span><input id="dPerson" placeholder="Name / company" value="${esc(t.person || "")}" /></label>
        <label class="field"><span>Email or phone</span><input id="dContact" placeholder="name@company.com" value="${esc(t.contact || "")}" /></label>
      </div>
      <div class="two">
        <label class="field"><span>Assignee</span><select id="dAssignee">${MEMBERS.map((u) => opt(u.id, t.assigneeId, esc(u.name) + (u.id === ME.id ? " (me)" : ""))).join("")}</select></label>
        <label class="field"><span>Due</span><input type="date" id="dDue" value="${esc(t.due || "")}" /></label>
        <label class="field"><span>Priority</span><select id="dPrio">${opt("high", t.priority, "High")}${opt("medium", t.priority, "Medium")}${opt("low", t.priority, "Low")}</select></label>
        <label class="field"><span>Status</span><select id="dStatus">${opt("todo", t.status, "To do")}${opt("doing", t.status, "In progress")}${opt("done", t.status, "Done")}</select></label>
        <label class="field fu-only" ${t.kind === "followup" ? "" : "hidden"}><span>Channel</span><select id="dChannel">${["email", "call", "message", "meeting"].map((c) => opt(c, t.channel || "email", c[0].toUpperCase() + c.slice(1))).join("")}</select></label>
        <label class="field"><span>Visible to</span><select id="dVis">${opt("team", t.visibility, "Team")}${opt("private", t.visibility, "Only assignee & me")}</select></label>
      </div>
      <label class="field"><span>Notes</span><textarea id="dNotes" placeholder="Context, links, next steps…">${esc(t.notes || "")}</textarea></label>
      ${t.meetingId ? `<a class="linked" href="#/m/${t.meetingId}">${icon("video")}<span>From meeting <b>${esc(t.meetingTitle || "")}</b></span></a>` : ""}
      ${!isNew ? `<p class="muted small">Created by ${esc(t.creatorName || "")} · ${new Date(t.createdAt).toLocaleString()}${t.completedAt ? ` · done ${new Date(t.completedAt).toLocaleDateString()}` : ""}</p>` : ""}
    </form>
    <div class="drawer-f">
      ${!isNew && (isAdmin() || t.creatorId === ME.id) ? `<button class="btn ghost danger" id="dDel">Delete</button>` : ""}
      ${!isNew && t.kind === "followup" ? `<button class="btn ghost" id="dMail">${icon("mail")}Draft</button>` : ""}
      <span class="sp"></span>
      <button class="btn" id="dCancel">Cancel</button>
      <button class="btn primary" id="dSave">${isNew ? "Create" : "Save"} <kbd style="background:transparent;color:#fff;border-color:rgba(255,255,255,.4)">⌘↵</kbd></button>
    </div>`;
  $("#drawer").hidden = false;
  setTimeout(() => $("#dTitle").focus(), 30);
  let kind = t.kind;
  box.querySelectorAll("#dKind button").forEach((b) => (b.onclick = () => {
    kind = b.dataset.k;
    box.querySelectorAll("#dKind button").forEach((x) => x.classList.toggle("on", x === b));
    box.querySelectorAll(".fu-only").forEach((x) => (x.hidden = kind !== "followup"));
  }));
  const save = async () => {
    const body = {
      title: $("#dTitle").value, kind, assigneeId: $("#dAssignee").value, due: $("#dDue").value, priority: $("#dPrio").value,
      status: $("#dStatus").value, visibility: $("#dVis").value, notes: $("#dNotes").value,
      person: $("#dPerson").value, contact: $("#dContact").value, channel: $("#dChannel").value,
    };
    if (!body.title.trim()) return $("#dTitle").focus();
    try {
      if (isNew) await createTask(body);
      else { await setTask(t, body); toast("Saved"); }
      closeDrawer();
      (after || route)();
    } catch (e) { fail(e); }
  };
  $("#dForm").onsubmit = (e) => { e.preventDefault(); save(); };
  $("#dSave").onclick = save;
  $("#dCancel").onclick = closeDrawer;
  $("#dClose").onclick = closeDrawer;
  box.onkeydown = (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } };
  if ($("#dDel")) $("#dDel").onclick = async () => {
    if (!confirm(`Delete “${t.title}”?`)) return;
    try { await api(`/tasks/${t.id}`, { method: "DELETE" }); closeDrawer(); toast("Deleted"); refreshCounts(); (after || route)(); } catch (e) { fail(e); }
  };
  if ($("#dMail")) $("#dMail").onclick = () => draftFollowup(t);
}
$("#newTaskBtn").onclick = () => openTask();

// Follow-up helpers: mail draft / Claude draft
function draftFollowup(t) {
  const subject = `Following up${t.meetingTitle ? `: ${t.meetingTitle}` : ""}`;
  const body = `Hi ${(t.person || "").split(" ")[0] || "there"},\n\n${t.title}.\n\n${t.notes ? `${t.notes}\n\n` : ""}Best,\n${ME.name || ME.username}`;
  const to = /@/.test(t.contact || "") ? t.contact : "";
  location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
async function claudeFollowup(t) {
  let context = "";
  if (t.meetingId) {
    try {
      const m = await api(`/meetings/${t.meetingId}`);
      context = m.summary?.summary
        ? `\n\nMeeting notes (${m.title}):\n${m.summary.summary}\nDecisions: ${(m.summary.decisions || []).join("; ")}`
        : m.transcript ? `\n\nMeeting transcript excerpt (${m.title}):\n${m.transcript.segments.map((x) => x.text).join(" ").slice(0, 3500)}` : "";
    } catch { /* meeting not visible */ }
  }
  const prompt = `Draft a short, warm and professional follow-up ${t.channel === "message" ? "chat message" : "email"} to ${t.person || "the client"}.\nPurpose: ${t.title}.${t.notes ? `\nNotes: ${t.notes}` : ""}${context}\n\nKeep it under 150 words with a clear next step.`;
  window.open(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`, "_blank");
}

// ---------------------------------------------------------------------------
// Home — "My day"
// ---------------------------------------------------------------------------
async function renderHome() {
  main.innerHTML = `<div class="hello"><div><h1>…</h1></div></div>`;
  let h;
  try { h = await api(`/home?today=${today()}`); } catch (e) { main.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  if (!location.hash.match(/^#?\/?$/)) return; // navigated away while loading
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = (ME.name || ME.username).split(" ")[0];
  const s = h.stats;
  const t = today();
  const now = Date.now();
  const events = (h.calendar.events || []).filter((e) => localISO(new Date(e.start)) === t).sort((a, b) => a.start.localeCompare(b.start));
  const upcoming = (h.calendar.events || []).filter((e) => Date.parse(e.start) > now && localISO(new Date(e.start)) !== t).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 3);
  const evRow = (e) => {
    const live = Date.parse(e.start) <= now && now <= Date.parse(e.end);
    const past = Date.parse(e.end) < now;
    return `<div class="ev ${live ? "now" : ""} ${past ? "past" : ""}">
      <div class="t"><b>${timeOf(e.start)}</b>${localISO(new Date(e.start)) !== t ? new Date(e.start).toLocaleDateString(undefined, { weekday: "short" }) : timeOf(e.end)}</div><div class="rail"></div>
      <div class="s"><b>${esc(e.subject)}</b><small>${live ? `<span class="live-dot">● LIVE · </span>` : ""}${e.platform ? `${esc(e.platform)} · ` : ""}${e.attendees?.length ? `${e.attendees.length} people` : esc(e.organizer || "")}</small></div>
      <div>${e.joinUrl && !past ? `<a class="btn sm ${live ? "primary" : ""}" href="${esc(e.joinUrl)}" target="_blank" rel="noopener">Join</a>` : ""}</div></div>`;
  };
  const openTasks = h.tasks.slice(0, 7);
  const kpi = (k, v, cls, href, ic, bar) => `<a class="kpi ${cls}" href="${href}"><div class="k">${icon(ic)}${k}</div><div class="v">${v}</div>${bar != null ? `<div class="bar"><span style="width:${Math.min(100, bar)}%"></span></div>` : ""}</a>`;
  const total = s.doneThisWeek + s.open;
  main.innerHTML = `
    <div class="hello"><div><h1>${greet}, ${esc(first)}</h1>
      <p class="muted">${new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} · ${events.length ? `${events.length} meeting${events.length > 1 ? "s" : ""} today` : "no meetings on your calendar today"}${s.dueToday ? ` · ${s.dueToday} task${s.dueToday > 1 ? "s" : ""} due` : ""}</p></div>
      <div class="actions"><button class="btn" id="hFollow">${icon("reply")}New follow-up</button><a class="btn primary" href="#/record">${icon("rec")}Record now</a></div></div>
    <div class="kpis">
      ${kpi("Due today", s.dueToday, s.dueToday ? "warn" : "", "#/tasks", "cal")}
      ${kpi("Overdue", s.overdue, s.overdue ? "alert" : "", "#/tasks", "clock")}
      ${kpi("Follow-ups due", s.followupsDue, s.followupsDue ? "warn" : "", "#/followups", "reply")}
      ${kpi("Done this week", s.doneThisWeek, "", "#/tasks", "check", total ? (s.doneThisWeek / total) * 100 : 0)}
      ${kpi("Meetings · 7 days", s.meetingsThisWeek, "", "#/meetings", "video")}
      ${kpi("Hours recorded", s.hoursThisWeek, "", "#/meetings", "clock")}
    </div>
    <form class="quick" id="hQuick">${icon("plus")}<input id="hQuickIn" placeholder="Add a task — try “Send proposal to Acme @rahul friday !high”" autocomplete="off" /><button class="btn primary sm">Add</button></form>
    <div class="home-grid">
      <div class="col">
        <section class="panel"><div class="panel-h"><h3>${icon("cal")}Today's schedule</h3>${h.calendar.syncedAt ? `<span class="muted small">synced ${relDay(h.calendar.syncedAt)}</span>` : ""}</div>
          <div class="panel-b agenda">${events.length ? events.map(evRow).join("") : h.calendar.syncedAt ? `<div class="empty-s"><b>Clear calendar today</b>Time for deep work.</div>` : `<div class="empty-s"><b>Bring your calendar in</b>Install the MeetMind desktop app and add your Outlook / Teams calendar — your schedule appears here and meetings are recorded automatically.<br/><br/><a class="btn sm" href="https://github.com/solutionconsulting2026-arch/MeetMind/releases" target="_blank" rel="noopener">Get the desktop app</a></div>`}
          ${upcoming.length ? `<div class="group-h" style="margin:8px -18px 0;padding-left:18px">Next up</div>${upcoming.map(evRow).join("")}` : ""}</div></section>
        <section class="panel"><div class="panel-h"><h3>${icon("check")}My tasks</h3><a href="#/tasks">View all ${s.open > 7 ? `(${h.tasks.length})` : ""} →</a></div>
          <div class="panel-b flush" id="hTasks">${openTasks.length ? openTasks.map((x) => taskRow(x)).join("") : `<div class="empty-s"><b>You're all caught up</b>Add a task above, or turn meeting action items into tasks.</div>`}</div></section>
      </div>
      <div class="col">
        <section class="panel"><div class="panel-h"><h3>${icon("reply")}Follow-ups</h3><a href="#/followups">All →</a></div>
          <div class="panel-b flush" id="hFu">${h.followups.length ? h.followups.slice(0, 5).map((x) => taskRow(x)).join("") : `<div class="empty-s"><b>No follow-ups pending</b>Promises made in meetings show up here.</div>`}</div></section>
        <section class="panel"><div class="panel-h"><h3>${icon("video")}Recent meetings</h3><a href="#/meetings">Library →</a></div>
          <div class="panel-b">${h.recent.length ? h.recent.map((m) => `<a class="mrow" href="#/m/${m.id}"><span class="ic">${icon(m.media?.video ? "screen" : "video")}</span>
            <span class="s"><b>${esc(m.title)}</b><small>${relDay(m.createdAt)} · ${fmt(m.durationSec)}${m.ownerId !== ME.id ? ` · ${esc((m.ownerName || "").split(" ")[0])}` : ""}</small></span>
            ${m.status !== "ready" ? `<span class="pill ${m.status}">${m.status}</span>` : ""}</a>`).join("") : `<div class="empty-s"><b>No meetings yet</b>Record your first one — it takes one click.</div>`}</div></section>
        ${h.unassignedActions.length ? `<section class="panel"><div class="panel-h"><h3>${icon("list")}Action items to assign</h3><a href="#/actions">All →</a></div>
          <div class="panel-b">${h.unassignedActions.slice(0, 5).map((a) => `<div class="ai" style="align-items:center"><div class="ai-t">${esc(a.text)}<div class="d">${a.owner ? `<b>${esc(a.owner)}</b> · ` : ""}<a class="tagx" href="#/m/${a.meetingId}">${esc(a.meetingTitle)}</a></div></div>
            <button class="btn sm mk" data-mk="${a.meetingId}|${a.id}">${icon("arrow")}Task</button></div>`).join("")}</div></section>` : ""}
      </div>
    </div>`;
  const rerender = () => location.hash.match(/^#?\/?$/) && renderHome();
  bindTaskRows($("#hTasks"), h.tasks, rerender);
  bindTaskRows($("#hFu"), h.followups, rerender);
  $("#hFollow").onclick = () => openTask({ kind: "followup" }, rerender);
  $("#hQuick").onsubmit = async (e) => {
    e.preventDefault();
    const p = parseQuick($("#hQuickIn").value);
    if (!p.title) return;
    try { await createTask(p); rerender(); } catch (err) { fail(err); }
  };
  main.querySelectorAll("[data-mk]").forEach((b) => (b.onclick = async () => {
    const [mid, aid] = b.dataset.mk.split("|");
    try { const t = await api(`/meetings/${mid}/action-items/${aid}/task`, { method: "POST", body: {} }); toast(`Task created for ${t.assigneeName}`); refreshCounts(); rerender(); } catch (err) { fail(err); }
  }));
}

// ---------------------------------------------------------------------------
// Tasks — list & board
// ---------------------------------------------------------------------------
const pref = (k, v) => (v === undefined ? localStorage.getItem(`mm.${k}`) : localStorage.setItem(`mm.${k}`, v));
async function renderTasks(kind = "task") {
  const isFu = kind === "followup";
  const view = isFu ? "cards" : pref("taskView") || "list";
  const scope = pref(`${kind}Scope`) || "mine";
  main.innerHTML = `
    <div class="page-head"><div><h1>${isFu ? "Follow-ups" : "Tasks"}</h1><p class="muted">${isFu ? "Every promise to get back to someone — never drop the ball." : "Your work and your team's, in one place. Action items from meetings land here automatically."}</p></div>
      <div class="actions"><button class="btn primary" id="tNew">${icon("plus")}New ${isFu ? "follow-up" : "task"}</button></div></div>
    <form class="quick" id="tQuick">${icon("plus")}<input id="tQuickIn" placeholder="${isFu ? "Follow up with @client about the renewal tomorrow" : "Add a task…  @person  friday  !high"}" autocomplete="off" /><button class="btn primary sm">Add</button></form>
    <div class="quick-hint">Shortcuts: <code>@name</code> assign · <code>today</code> <code>tomorrow</code> <code>fri</code> <code>next week</code> due · <code>!high</code> priority${isFu ? "" : " · <code>#fu</code> follow-up"}</div>
    <div class="toolbar">
      <div class="seg" id="tScope">${[["mine", "Assigned to me"], ["created", "Created by me"], ["all", "Team"]].map(([k, l]) => `<button class="${scope === k ? "on" : ""}" data-s="${k}">${l}</button>`).join("")}</div>
      <input class="input" id="tFilter" placeholder="Filter…" />
      <span class="grow"></span>
      <label class="switch small"><input type="checkbox" id="tDone" ${pref("showDone") === "1" ? "checked" : ""} /><span></span>Show done</label>
      ${isFu ? "" : `<div class="seg" id="tView"><button class="${view === "list" ? "on" : ""}" data-v="list">${icon("rows")}List</button><button class="${view === "board" ? "on" : ""}" data-v="board">${icon("board")}Board</button></div>`}
    </div>
    <div id="tBody"><div class="empty-s">Loading…</div></div>`;
  let list = [];
  const draw = () => {
    const q = $("#tFilter").value.toLowerCase();
    const showDone = $("#tDone").checked;
    const rows = list.filter((t) => t.kind === kind && (!q || `${t.title} ${t.person || ""} ${t.assigneeName} ${t.meetingTitle || ""}`.toLowerCase().includes(q)));
    const body = $("#tBody");
    const showAssignee = scope !== "mine";
    if (isFu) return drawFollowups(body, rows, showDone, draw, load);
    if (view === "board") return drawBoard(body, rows, showAssignee, load);
    const t = today();
    const groups = [
      ["Overdue", (x) => x.due && x.due < t, "over"],
      ["Today", (x) => x.due === t],
      ["Next 7 days", (x) => x.due > t && x.due <= addDays(t, 7)],
      ["Later", (x) => x.due > addDays(t, 7)],
      ["No date", (x) => !x.due],
    ];
    const open = rows.filter((x) => x.status !== "done");
    const done = rows.filter((x) => x.status === "done").sort((a, b) => (b.completedAt || "").localeCompare(a.completedAt || ""));
    let html = "";
    for (const [label, fn, cls] of groups) {
      const g = open.filter(fn);
      if (g.length) html += `<div class="group-h ${cls || ""}">${label} <span class="n">${g.length}</span></div>${g.map((x) => taskRow(x, { showAssignee })).join("")}`;
    }
    if (showDone && done.length) html += `<div class="group-h">Done <span class="n">${done.length}</span></div>${done.slice(0, 50).map((x) => taskRow(x, { showAssignee })).join("")}`;
    body.innerHTML = `<div class="panel tlist">${html || `<div class="empty-s"><b>${q ? "No matches" : "Nothing here yet"}</b>${q ? "Try another filter." : "Add your first task above — or record a meeting and its action items appear here."}</div>`}</div>`;
    bindTaskRows(body, list, draw);
  };
  const load = async () => {
    try { list = await api(`/tasks?scope=${scope}&kind=${kind}`); } catch (e) { return fail(e); }
    if (location.hash.split("/")[1] === (isFu ? "followups" : "tasks")) draw();
  };
  $("#tFilter").oninput = draw;
  $("#tDone").onchange = () => { pref("showDone", $("#tDone").checked ? "1" : "0"); draw(); };
  main.querySelectorAll("#tScope button").forEach((b) => (b.onclick = () => { pref(`${kind}Scope`, b.dataset.s); renderTasks(kind); }));
  main.querySelectorAll("#tView button").forEach((b) => (b.onclick = () => { pref("taskView", b.dataset.v); renderTasks(kind); }));
  $("#tNew").onclick = () => openTask({ kind }, load);
  $("#tQuick").onsubmit = async (e) => {
    e.preventDefault();
    const p = parseQuick($("#tQuickIn").value);
    if (!p.title) return;
    if (isFu) p.kind = "followup";
    try { await createTask(p); $("#tQuickIn").value = ""; load(); } catch (err) { fail(err); }
  };
  await load();
}

function drawBoard(body, rows, showAssignee, reload) {
  const cols = [["todo", "To do"], ["doing", "In progress"], ["done", "Done"]];
  const showDone = $("#tDone").checked;
  body.innerHTML = `<div class="board">${cols.map(([k, l]) => {
    let items = rows.filter((t) => t.status === k);
    if (k === "done" && !showDone) items = items.filter((t) => t.completedAt && Date.now() - Date.parse(t.completedAt) < 7 * 864e5);
    return `<div class="bcol" data-col="${k}"><h4>${l} <span class="n">${items.length}</span></h4>
      ${items.map((t) => `<div class="bcard" draggable="true" data-task="${t.id}"><b>${esc(t.title)}</b><div class="meta">${taskMeta({ ...t, status: "todo" }, { showAssignee: false })}${showAssignee || t.assigneeId !== ME.id ? avatar(t.assigneeName, "xs") : ""}</div></div>`).join("")}</div>`;
  }).join("")}</div>`;
  body.querySelectorAll(".bcard").forEach((c) => {
    c.ondragstart = (e) => { e.dataTransfer.setData("text/plain", c.dataset.task); c.classList.add("dragging"); };
    c.ondragend = () => c.classList.remove("dragging");
    c.onclick = () => openTask(rows.find((t) => t.id === c.dataset.task), reload);
  });
  body.querySelectorAll(".bcol").forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add("over"); };
    col.ondragleave = () => col.classList.remove("over");
    col.ondrop = async (e) => {
      e.preventDefault();
      col.classList.remove("over");
      const t = rows.find((x) => x.id === e.dataTransfer.getData("text/plain"));
      if (!t || t.status === col.dataset.col) return;
      col.append(body.querySelector(`.bcard[data-task="${t.id}"]`));
      try { await setTask(t, { status: col.dataset.col }); reload(); } catch (err) { fail(err); reload(); }
    };
  });
}

function drawFollowups(body, rows, showDone, redraw, reload) {
  const t = today();
  const open = rows.filter((x) => x.status !== "done");
  const groups = [
    ["Overdue", (x) => x.due && x.due < t, "over"],
    ["Due today", (x) => x.due === t, "today"],
    ["Upcoming", (x) => x.due > t],
    ["No date", (x) => !x.due],
  ];
  const chIcon = { email: "mail", call: "phone", message: "chat", meeting: "video" };
  const card = (x, cls = "") => {
    const d = dueInfo(x.due, x.status === "done");
    return `<div class="fu ${cls}" data-id="${x.id}">
      <div class="who">${avatar(x.person || x.assigneeName, "")}<div><b>${esc(x.person || x.assigneeName)}</b><small>${x.person ? `${icon(chIcon[x.channel] || "mail")} ${esc(x.channel || "email")}${x.contact ? ` · ${esc(x.contact)}` : ""}` : `owner${x.meetingTitle ? " · from a meeting" : ""}`}</small></div></div>
      <div class="ttl" data-open="${x.id}">${esc(x.title)}</div>
      <div class="meta" style="display:flex;gap:10px;flex-wrap:wrap">${d.label ? `<span class="chip ${d.cls}">${icon("cal")}${d.label}</span>` : ""}${x.meetingId ? `<a class="tagx" href="#/m/${x.meetingId}">${esc(x.meetingTitle || "Meeting")}</a>` : ""}${x.person && x.assigneeId !== ME.id ? `<span class="chip">${avatar(x.assigneeName, "xs")}${esc(x.assigneeName)}</span>` : ""}</div>
      <div class="acts">${x.status === "done" ? `<button class="btn sm" data-a="reopen">Reopen</button>` : `
        <button class="btn sm primary" data-a="done">${icon("check")}Done</button>
        <button class="btn sm" data-a="mail">${icon("mail")}Draft</button>
        <button class="btn sm" data-a="claude">${icon("spark")}Claude</button>
        <button class="btn sm ghost" data-a="snooze" title="Snooze">${icon("snooze")}</button>`}</div></div>`;
  };
  let html = "";
  for (const [label, fn, cls] of groups) {
    const g = open.filter(fn);
    if (g.length) html += `<div class="section-t ${cls === "over" ? "over" : ""}">${label} <span class="n">${g.length}</span></div><div class="fu-grid">${g.map((x) => card(x, cls)).join("")}</div>`;
  }
  const done = rows.filter((x) => x.status === "done");
  if (showDone && done.length) html += `<div class="section-t">Done <span class="n">${done.length}</span></div><div class="fu-grid">${done.slice(0, 30).map((x) => card(x)).join("")}</div>`;
  body.innerHTML = html || `<div class="panel"><div class="empty-s"><b>No follow-ups</b>Add one above. Action items like “send the deck to Acme” become follow-ups automatically.</div></div>`;
  body.querySelectorAll("[data-open]").forEach((el) => (el.onclick = () => openTask(rows.find((x) => x.id === el.dataset.open), reload)));
  body.querySelectorAll("[data-a]").forEach((b) => (b.onclick = async () => {
    const x = rows.find((r) => r.id === b.closest(".fu").dataset.id);
    try {
      if (b.dataset.a === "done") { await setTask(x, { status: "done" }, { undoable: "Follow-up closed" }); redraw(); }
      if (b.dataset.a === "reopen") { await setTask(x, { status: "todo" }); redraw(); }
      if (b.dataset.a === "mail") draftFollowup(x);
      if (b.dataset.a === "claude") claudeFollowup(x);
      if (b.dataset.a === "snooze") {
        const base = x.due && x.due > today() ? x.due : today();
        const next = addDays(base, x.due && x.due >= today() ? 2 : 1);
        await setTask(x, { due: next }, { undoable: `Snoozed to ${dueInfo(next).label}` });
        redraw();
      }
    } catch (err) { fail(err); }
  }));
}

// ---------------------------------------------------------------------------
// Meetings library
// ---------------------------------------------------------------------------
async function renderMeetings() {
  await refreshList();
  const scope = pref("mScope") || "all";
  main.innerHTML = `
    <div class="page-head"><div><h1>Meetings</h1><p class="muted">${meetingsCache.length} recording${meetingsCache.length === 1 ? "" : "s"} · transcripts, notes and screen recordings</p></div>
      <div class="actions"><button class="btn" id="mImport">${icon("upload")}Import</button><a class="btn primary" href="#/record">${icon("rec")}Record</a></div></div>
    <div class="toolbar">
      <div class="seg" id="mScope">${[["all", "All"], ["mine", "Mine"], ["shared", "Shared with me"]].map(([k, l]) => `<button class="${scope === k ? "on" : ""}" data-s="${k}">${l}</button>`).join("")}</div>
      <input class="input" id="mFilter" placeholder="Search titles & notes…" />
    </div>
    <div id="mBody"></div>`;
  const bars = (id) => { let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return Array.from({ length: 32 }, (_, i) => `<span style="height:${18 + ((h >> (i % 24)) % 60)}%"></span>`).join(""); };
  const card = (m) => {
    const open = (m.actionItems || []).filter((a) => !a.done).length;
    return `<a class="mcard" href="#/m/${m.id}"><div class="thumb"><div class="wave">${bars(m.id)}</div>
      <div class="badges">${m.calendar?.platform ? `<span class="pill plat">${esc(m.calendar.platform)}</span>` : ""}${m.media?.video ? `<span class="pill vid">${icon("screen")}Screen</span>` : ""}${m.status !== "ready" ? `<span class="pill ${m.status}">${m.status}</span>` : ""}</div>
      <span class="dur">${fmt(m.durationSec)}</span></div>
      <div class="body"><b>${esc(m.title)}</b><p>${esc(m.summary?.summary || (m.status === "ready" ? "Transcript ready — open to read or send to Claude." : m.error || "Processing…"))}</p></div>
      <div class="foot">${avatar(m.ownerName || "Administrator", "xs")}<span class="sp">${esc(m.ownerId === ME.id ? "You" : m.ownerName || "Administrator")} · ${relDay(m.createdAt)}</span>${open ? `<span class="chip">${icon("check")}${open}</span>` : ""}${m.shared ? `<span class="chip">${icon("users")}</span>` : ""}</div></a>`;
  };
  const draw = () => {
    const q = $("#mFilter").value.toLowerCase();
    const rows = meetingsCache.filter((m) => (scope === "mine" ? m.ownerId === ME.id : scope === "shared" ? m.ownerId !== ME.id : true))
      .filter((m) => !q || `${m.title} ${m.summary?.summary || ""} ${m.calendar?.attendees?.join(" ") || ""}`.toLowerCase().includes(q));
    const t = today();
    const sections = [["Today", (m) => localISO(new Date(m.createdAt)) === t], ["This week", (m) => Date.now() - Date.parse(m.createdAt) < 7 * 864e5], ["Earlier", () => true]];
    const used = new Set();
    let html = "";
    for (const [label, fn] of sections) {
      const g = rows.filter((m) => !used.has(m.id) && fn(m));
      g.forEach((m) => used.add(m.id));
      if (g.length) html += `<div class="section-t">${label} <span class="n">${g.length}</span></div><div class="mgrid">${g.map(card).join("")}</div>`;
    }
    $("#mBody").innerHTML = html || `<div class="panel"><div class="empty-s"><b>${q ? "No matches" : "No meetings yet"}</b>${q ? "Try a different search." : "Record a meeting or import a file to get started."}</div></div>`;
  };
  $("#mFilter").oninput = draw;
  main.querySelectorAll("#mScope button").forEach((b) => (b.onclick = () => { pref("mScope", b.dataset.s); renderMeetings(); }));
  $("#mImport").onclick = () => $("#importBtn").click();
  draw();
}

// ---------------------------------------------------------------------------
// Command palette (⌘K) & keyboard shortcuts
// ---------------------------------------------------------------------------
const pal = { items: [], sel: 0 };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
$("#cmdkKey").textContent = isMac ? "⌘K" : "Ctrl K";
function openPalette() {
  $("#palette").hidden = false;
  $("#palIn").value = "";
  drawPalette();
  setTimeout(() => $("#palIn").focus(), 10);
  if (!meetingsCache.length) refreshList().then(drawPalette).catch(() => {});
}
const closePalette = () => { $("#palette").hidden = true; document.activeElement?.blur(); };
function drawPalette() {
  const q = $("#palIn").value.trim();
  const ql = q.toLowerCase();
  const go = (h) => () => (location.hash = h);
  const commands = [
    { g: "Go to", t: "Home", i: "home", run: go("#/"), k: "G H" },
    { g: "Go to", t: "Meetings", i: "video", run: go("#/meetings"), k: "G M" },
    { g: "Go to", t: "Tasks", i: "check", run: go("#/tasks"), k: "G T" },
    { g: "Go to", t: "Tickets — raise a bug or DevOps request", i: "ticket", run: go("#/tickets") },
    ...(isAdmin() ? [{ g: "Go to", t: "Deploy code — push to Azure Repo", i: "code", run: go("#/deploy") }] : []),
    { g: "Go to", t: "Follow-ups", i: "reply", run: go("#/followups"), k: "G F" },
    { g: "Go to", t: "Action items", i: "list", run: go("#/actions") },
    { g: "Actions", t: "New task", i: "plus", run: () => openTask(), k: "N" },
    { g: "Actions", t: "New follow-up", i: "reply", run: () => openTask({ kind: "followup" }) },
    { g: "Actions", t: "Record a meeting", i: "rec", run: go("#/record"), k: "R" },
    { g: "Actions", t: "Import a recording or transcript", i: "upload", run: () => $("#importBtn").click() },
    { g: "Actions", t: "Connect Claude", i: "spark", run: () => connectDialog() },
    { g: "Go to", t: "My account", i: "user", run: go("#/account") },
    ...(isAdmin() ? [{ g: "Go to", t: "Team & users", i: "users", run: go("#/team") }] : []),
  ];
  let items = commands.filter((c) => !ql || c.t.toLowerCase().includes(ql));
  if (ql) {
    const ms = meetingsCache.filter((m) => `${m.title} ${m.summary?.summary || ""}`.toLowerCase().includes(ql)).slice(0, 6)
      .map((m) => ({ g: "Meetings", t: m.title, i: "video", sub: relDay(m.createdAt), run: go(`#/m/${m.id}`) }));
    const ts = tasksCache.filter((t) => t.title.toLowerCase().includes(ql)).slice(0, 6)
      .map((t) => ({ g: "Tasks", t: t.title, i: t.kind === "followup" ? "reply" : "check", sub: dueInfo(t.due).label, run: () => openTask(t) }));
    const p = parseQuick(q);
    items = [...items, ...ms, ...ts, { g: "Create", t: `Create task “${p.title}”`, i: "plus", sub: [p.assigneeName, p.due && dueInfo(p.due).label].filter(Boolean).join(" · "), run: () => createTask(p).then(() => route()).catch(fail) }];
  }
  pal.items = items;
  pal.sel = Math.min(pal.sel, Math.max(0, items.length - 1));
  let g = "";
  $("#palList").innerHTML = items.map((it, i) => `${it.g !== g ? `<div class="grp">${(g = it.g)}</div>` : ""}<div class="pi ${i === pal.sel ? "on" : ""}" data-i="${i}">${icon(it.i)}<span>${esc(it.t)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ""}${it.k ? `<kbd>${it.k}</kbd>` : ""}</div>`).join("") || `<div class="empty-s">No results</div>`;
  $("#palList").querySelectorAll(".pi").forEach((el) => {
    el.onmouseenter = () => { pal.sel = Number(el.dataset.i); $("#palList").querySelectorAll(".pi").forEach((x) => x.classList.toggle("on", x === el)); };
    el.onclick = () => runPal(Number(el.dataset.i));
  });
  $("#palList .pi.on")?.scrollIntoView({ block: "nearest" });
}
function runPal(i) { const it = pal.items[i]; closePalette(); it?.run(); }
$("#palIn").oninput = () => { pal.sel = 0; drawPalette(); };
$("#palIn").onkeydown = (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); pal.sel = Math.min(pal.items.length - 1, pal.sel + 1); drawPalette(); }
  if (e.key === "ArrowUp") { e.preventDefault(); pal.sel = Math.max(0, pal.sel - 1); drawPalette(); }
  if (e.key === "Enter") { e.preventDefault(); runPal(pal.sel); }
};
$("#palette").onclick = (e) => e.target.id === "palette" && closePalette();
$("#cmdkBtn").onclick = openPalette;

let gPending = 0;
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#palette").hidden ? openPalette() : closePalette(); return; }
  if (e.key === "Escape") { if (!$("#palette").hidden) closePalette(); else if (!$("#drawer").hidden) closeDrawer(); document.body.classList.remove("nav-open"); return; }
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (typing || e.metaKey || e.ctrlKey || e.altKey || !$("#login").hidden || !$("#palette").hidden || !$("#drawer").hidden || $("#dlg").open) return;
  const k = e.key.toLowerCase();
  if (Date.now() - gPending < 900) {
    gPending = 0;
    const to = { h: "#/", m: "#/meetings", t: "#/tasks", f: "#/followups", a: "#/actions" }[k];
    if (to) { e.preventDefault(); location.hash = to; }
    return;
  }
  if (k === "g") gPending = Date.now();
  else if (k === "n" || k === "c") { e.preventDefault(); openTask(); }
  else if (k === "/") { e.preventDefault(); openPalette(); }
  else if (k === "r") location.hash = "#/record";
});
$("#menuBtn").onclick = () => document.body.classList.toggle("nav-open");

// ---------------------------------------------------------------------------
// Routing & boot
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Tickets: Azure Boards work item + Teams channel post, from one text box
// ---------------------------------------------------------------------------
const PRIO = { 1: "P1 · Critical", 2: "P2 · High", 3: "P3 · Medium", 4: "P4 · Low" };
const catIcon = (c) => (/bug/i.test(`${c.workItemType} ${c.name}`) ? "bug" : /cloud|devops|infra/i.test(c.name) ? "cloud" : "ticket");
let TICKET_CAT = null;

async function renderTickets(showSettings = false) {
  const [st, list] = await Promise.all([api("/tickets/settings"), api("/tickets")]);
  if (!TICKET_CAT || !st.categories.some((c) => c.id === TICKET_CAT)) TICKET_CAT = st.categories[0]?.id;
  const ready = st.adoReady || st.categories.some((c) => c.teamsReady);
  const cat = () => st.categories.find((c) => c.id === TICKET_CAT) || {};
  main.innerHTML = `
    <div class="head"><div><h1>Tickets</h1>
      <div class="muted">Describe the issue once. MeetMind files it in Azure Boards and posts it to the owning team's Teams channel.</div></div>
      ${isAdmin() ? `<a class="btn" href="#/tickets/${showSettings ? "" : "settings"}">${icon(showSettings ? "x" : "gear")}${showSettings ? "Close settings" : "Settings"}</a>` : ""}</div>
    ${!ready ? `<div class="banner">${isAdmin() ? `Connect Azure DevOps and a Teams channel in <a href="#/tickets/settings">Settings</a> to start filing tickets.` : "An admin needs to connect Azure DevOps and Teams before tickets can be filed."}</div>` : ""}
    ${showSettings && isAdmin() ? ticketSettingsHtml(st) : ""}
    <section class="tk-ask">
      <div class="tk-ask-h">${icon("spark")}<div><b>Describe the ticket</b><span>${CONFIG.claude ? "AI picks the type, fills the template and the Azure DevOps fields. You review, then file." : "MeetMind picks the type and fills what it can. Switch on AI notes (Team) for full understanding."}</span></div></div>
      <div class="tk-ask-box">
        <textarea id="tkPrompt" rows="2" placeholder="e.g. Upgrade build on presales-hdfc-demo to 27R3, urgent"></textarea>
        <button class="btn primary" type="button" id="tkDraft" ${ready ? "" : "disabled"}>${icon("spark")}Draft</button>
      </div>
      <div class="tk-examples">${[
        "Upgrade build on presales-meadg to 27R3",
        "Deploy lead and loan services on presales-hdfc-corp, high priority",
        "Lead conversion fails when PAN is blank in HDFC UAT",
      ].map((x) => `<button type="button" class="tk-ex">${esc(x)}</button>`).join("")}<a href="#" id="tkManual">Fill in manually</a></div>
      <div class="tk-draftmsg" id="tkDraftMsg"></div>
    </section>
    <form class="card tk-new" id="tkForm" hidden>
      <div class="tk-review-h"><b>Review</b><span class="muted">Edit anything, then file it.</span></div>
      <div class="tk-types">${st.categories.map((c) => `<button type="button" class="tk-type${c.id === TICKET_CAT ? " on" : ""}" data-cat="${esc(c.id)}">${icon(catIcon(c))}<span><b>${esc(c.name)}</b><small>${esc(c.workItemType)} · ${esc(c.project || "no project")}</small></span>${c.teamsReady ? `<em title="Posts to Teams">${icon("chat")}</em>` : ""}</button>`).join("")}</div>
      <input id="tkTitle" class="tk-title" placeholder="One-line summary — e.g. Lead conversion fails when PAN is blank" maxlength="250" required />
      <div class="tk-fields" id="tkFields"></div>
      <textarea id="tkDesc" rows="6" placeholder="Steps to reproduce, environment / client, expected vs actual, impact…&#10;Tip: type !p1 or !high anywhere to set priority."></textarea>
      <div class="tk-foot">
        <label class="field inline"><span>Parent #</span><input id="tkParent" inputmode="numeric" style="width:110px" /></label>
        <label class="field inline"><span>Priority</span><select id="tkPrio">${[1, 2, 3, 4].map((p) => `<option value="${p}"${p === 3 ? " selected" : ""}>${PRIO[p]}</option>`).join("")}</select></label>
        <span class="muted" id="tkRoute"></span>
        <button class="btn primary" type="submit" id="tkGo" ${ready ? "" : "disabled"}>${icon("arrow")}Create &amp; notify</button>
      </div>
      <div class="status err" id="tkErr"></div>
    </form>
    <section class="panel"><div class="panel-h"><h3>${icon("ticket")}Recent tickets</h3><span class="muted">${list.length}</span></div>
      ${list.length ? `<div class="tk-list">${list.map(ticketRow).join("")}</div>` : `<p class="empty">No tickets yet.</p>`}
    </section>`;

  let lastTemplate = "";
  const showRoute = () => {
    const c = cat();
    $("#tkRoute").innerHTML = [
      st.adoReady && c.project ? `${icon("board")} ${esc(c.project)} → ${esc(c.workItemType || "")}${c.assignedTo ? ` · ${esc(c.assignedTo.split("@")[0])}` : ""}` : "",
      c.teamsReady ? `${icon("chat")} Teams` : "",
    ].filter(Boolean).join(" &nbsp; ");
    $("#tkParent").placeholder = c.parentId || "optional";
    $("#tkFields").innerHTML = (c.fields || []).map((f, i) => `<label class="field"><span>${esc(f.name)}${f.required ? ' <b class="req">*</b>' : ""}</span>${
      f.allowed.length
        ? `<select data-ref="${esc(f.ref)}" ${f.required ? "required" : ""}><option value="">Choose…</option>${f.allowed.map((v) => `<option${v === f.value ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>`
        : `<input data-ref="${esc(f.ref)}" value="${esc(f.value)}" ${f.required ? "required" : ""} />`}</label>`).join("");
    const d = $("#tkDesc");
    if (!d.value.trim() || d.value === lastTemplate) d.value = c.template || "";
    lastTemplate = c.template || "";
  };
  showRoute();
  const openForm = () => { $("#tkForm").hidden = false; };
  $("#tkManual").onclick = (e) => { e.preventDefault(); openForm(); $("#tkTitle").focus(); };
  main.querySelectorAll(".tk-ex").forEach((b) => (b.onclick = () => { $("#tkPrompt").value = b.textContent; $("#tkPrompt").focus(); }));
  const runDraft = async () => {
    const text = $("#tkPrompt").value.trim();
    if (!text) return $("#tkPrompt").focus();
    const btn = $("#tkDraft");
    btn.disabled = true; btn.innerHTML = `${icon("spark")}Drafting…`;
    $("#tkDraftMsg").className = "tk-draftmsg"; $("#tkDraftMsg").textContent = "";
    try {
      const d = await api("/tickets/draft", { method: "POST", body: { text } });
      TICKET_CAT = d.categoryId;
      main.querySelectorAll(".tk-type").forEach((x) => x.classList.toggle("on", x.dataset.cat === d.categoryId));
      $("#tkDesc").value = "";
      showRoute();
      $("#tkTitle").value = d.title;
      if (d.description) $("#tkDesc").value = d.description;
      $("#tkPrio").value = String(d.priority);
      $("#tkParent").value = d.parentId && d.parentId !== cat().parentId ? d.parentId : "";
      main.querySelectorAll("#tkFields [data-ref]").forEach((i) => { if (d.fields[i.dataset.ref] != null) i.value = d.fields[i.dataset.ref]; });
      openForm();
      main.querySelectorAll("#tkForm input, #tkForm select, #tkForm textarea").forEach((i) => i.classList.toggle("tk-miss", i.required && !i.value.trim()));
      $("#tkForm").classList.remove("flash"); void $("#tkForm").offsetWidth; $("#tkForm").classList.add("flash");
      const m = $("#tkDraftMsg");
      m.className = `tk-draftmsg ${d.missing.length ? "warn" : "ok"}`;
      m.innerHTML = `${icon(d.missing.length ? "clock" : "tick")}<span><b>${esc(d.category)}</b> · ${PRIO[d.priority]}${d.ai ? "" : " · basic match (no AI)"} — ${d.missing.length ? `please add: <b>${d.missing.map(esc).join(", ")}</b>` : "ready to file. Check it below and press <b>Create &amp; notify</b>."}</span>`;
      (main.querySelector(".tk-miss") || $("#tkGo")).focus();
    } catch (err) {
      $("#tkDraftMsg").className = "tk-draftmsg err"; $("#tkDraftMsg").textContent = err.message;
    }
    btn.disabled = false; btn.innerHTML = `${icon("spark")}Draft`;
  };
  $("#tkDraft").onclick = runDraft;
  $("#tkPrompt").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); runDraft(); } };
  main.addEventListener("input", (e) => { if (e.target.classList?.contains("tk-miss") && e.target.value.trim()) e.target.classList.remove("tk-miss"); });
  main.querySelectorAll(".tk-type").forEach((b) => (b.onclick = () => {
    TICKET_CAT = b.dataset.cat;
    main.querySelectorAll(".tk-type").forEach((x) => x.classList.toggle("on", x === b));
    showRoute();
  }));
  $("#tkDesc").oninput = (e) => {
    const m = e.target.value.match(/!(p[1-4]|critical|urgent|high|medium|low)\b/i);
    if (m) $("#tkPrio").value = { p1: 1, critical: 1, urgent: 1, p2: 2, high: 2, p3: 3, medium: 3, p4: 4, low: 4 }[m[1].toLowerCase()];
  };
  $("#tkForm").onsubmit = async (e) => {
    e.preventDefault();
    const go = $("#tkGo");
    go.disabled = true; go.textContent = "Filing…"; $("#tkErr").textContent = "";
    try {
      const t = await api("/tickets", { method: "POST", body: {
        categoryId: TICKET_CAT, title: $("#tkTitle").value,
        description: $("#tkDesc").value.replace(/!(p[1-4]|critical|urgent|high|medium|low)\b/gi, "").trim(), priority: Number($("#tkPrio").value),
        parentId: $("#tkParent").value.trim() || undefined,
        fields: Object.fromEntries([...main.querySelectorAll("#tkFields [data-ref]")].map((i) => [i.dataset.ref, i.value.trim()])),
      } });
      toast(t.adoId ? `Filed #${t.adoId}${t.teams === "sent" ? " and posted to Teams" : ""}` : t.teams === "sent" ? "Posted to Teams" : "Saved", { err: Boolean(t.adoError || t.teams === "failed") });
      renderTickets(showSettings);
    } catch (err) {
      $("#tkErr").textContent = err.message; go.disabled = false; go.innerHTML = `${icon("arrow")}Create &amp; notify`;
    }
  };
  if (showSettings && isAdmin()) bindTicketSettings(st);
}

function ticketRow(t) {
  const when = new Date(t.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `<div class="tk-row">
    <span class="tk-prio p${t.priority}">P${t.priority}</span>
    <div class="tk-main"><b>${esc(t.title)}</b>
      <div class="muted">${esc(t.category)} · ${esc(t.creatorName)} · ${when}${t.meetingTitle ? ` · ${esc(t.meetingTitle)}` : ""}</div>
      ${t.adoError ? `<div class="status err">Azure Boards: ${esc(t.adoError)}</div>` : ""}${t.teams === "failed" ? `<div class="status err">Teams: ${esc(t.teamsError || "failed")}</div>` : ""}</div>
    <div class="tk-links">
      ${t.adoUrl ? `<a class="tagx" href="${esc(t.adoUrl)}" target="_blank" rel="noopener">${icon("board")}#${t.adoId} ${icon("ext")}</a>` : ""}
      ${t.teams === "sent" ? `<span class="tagx ok">${icon("chat")}Teams</span>` : ""}
    </div></div>`;
}

function ticketSettingsHtml(st) {
  return `<form class="card tk-settings" id="tkSet">
    <h3>${icon("board")}Azure DevOps</h3>
    <div class="tk-grid two">
      <label class="field"><span>Organization</span><input name="org" value="${esc(st.org)}" placeholder="acidaes" /></label>
      <label class="field"><span>Personal access token${st.patFromEnv ? " (set on the server)" : ""}</span><input name="pat" type="password" value="${esc(st.pat)}" placeholder="Work Items: Read &amp; write" ${st.patFromEnv ? "disabled" : ""} autocomplete="off" /></label>
    </div>
    <div class="help muted">Token: Azure DevOps → User settings → Personal access tokens → New token → Scope <b>Work Items: Read &amp; write</b>. Stored privately on the server; never shown again.</div>
    <h3>${icon("ticket")}Ticket types &amp; routing</h3>
    <div id="tkCats">${st.categories.map(catEditor).join("")}</div>
    <datalist id="tkTypes"></datalist>
    <button class="btn sm" type="button" id="tkAddCat">${icon("plus")}Add type</button>
    <div class="help muted"><b>Import from work item #</b> copies project, type, area, iteration, assignee, tags and parent from an existing item (e.g. 590863 for a deployment). Each type files into its own project.</div>
    <div class="help muted">Teams link: in the target channel → <b>⋯ → Workflows → “Post to a channel when a webhook request is received”</b> → copy the URL it gives you.</div>
    <div class="tk-foot"><span class="status" id="tkSetMsg"></span>
      <button class="btn" type="button" id="tkTest">Test Azure DevOps</button>
      <button class="btn primary" type="submit">Save settings</button></div>
  </form>`;
}
function catEditor(c = {}) {
  const f = (k, label, ph = "", cls = "") => `<label class="field ${cls}"><span>${label}</span><input data-k="${k}" value="${esc(c[k] || "")}" placeholder="${ph}" ${k === "workItemType" ? 'list="tkTypes"' : ""} /></label>`;
  return `<div class="tk-cat" data-id="${esc(c.id || "")}">
    <div class="tk-import wide6"><span>${icon("board")}</span><input data-imp placeholder="Import from work item #  e.g. 590863" inputmode="numeric" /><button class="btn sm" type="button" data-a="import">Import</button><span class="muted" data-impmsg></span></div>
    ${f("name", "Name", "Build upgrade")}
    ${f("project", "Project", "Cloud-DevOps")}
    ${f("workItemType", "Work item type", "Task / Bug / …")}
    ${f("areaPath", "Area path", "Cloud-DevOps")}
    ${f("iterationPath", "Iteration", "optional")}
    ${f("parentId", "Parent #", "e.g. Epic 590642")}
    ${f("assignedTo", "Assign to", "name@businessnext.com")}
    ${f("tags", "Tags", "#demo")}
    <div class="tk-flds wide6"><div class="tk-flds-h"><b>Extra Azure DevOps fields</b><span class="muted">shown on the ticket form · value = default</span><button class="btn sm" type="button" data-a="loadf">Load required fields</button></div>
      <div data-flist>${(c.fields || []).map(fieldRow).join("") || '<span class="muted" data-none>None — click “Load required fields” if Azure DevOps asks for more.</span>'}</div></div>
    <label class="field wide4"><span>Message template</span><textarea data-k="template" rows="2" placeholder="Hi Amay,&#10;Please upgrade the build for NS : ">${esc(c.template || "")}</textarea></label>
    <label class="field wide6"><span>Teams channel webhook</span><input data-k="teamsWebhook" value="${esc(c.teamsWebhook || "")}" placeholder="https://…logic.azure.com/… or …powerplatform.com/…" autocomplete="off" /></label>
    <div class="tk-cat-act wide6">${c.id && c.teamsReady ? `<button class="btn sm" type="button" data-a="teams">Test Teams</button>` : ""}<button class="btn sm danger" type="button" data-a="del">Remove</button></div>
  </div>`;
}
function fieldRow(f) {
  return `<div class="tk-frow" data-ref="${esc(f.ref)}" data-name="${esc(f.name)}" data-allowed="${esc(JSON.stringify(f.allowed || []))}">
    <span class="tk-fname">${esc(f.name)}<small>${esc(f.ref)}</small></span>
    ${f.allowed?.length ? `<select data-fv><option value="">— no default —</option>${f.allowed.map((v) => `<option${v === f.value ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>` : `<input data-fv value="${esc(f.value || "")}" placeholder="default (optional)" />`}
    <label class="tk-freq"><input type="checkbox" data-freq ${f.required ? "checked" : ""}/> required</label>
    <button class="btn sm" type="button" data-a="delf" title="Remove">${icon("x")}</button></div>`;
}
function bindTicketSettings(st) {
  const msg = (t, err) => { const m = $("#tkSetMsg"); m.textContent = t; m.className = `status${err ? " err" : " ok"}`; };
  const collect = () => {
    const f = $("#tkSet");
    return {
      org: f.org.value, ...(st.patFromEnv ? {} : { pat: f.pat.value }),
      categories: [...main.querySelectorAll(".tk-cat")].map((el) => {
        const o = { id: el.dataset.id || el.querySelector('[data-k="name"]').value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") };
        el.querySelectorAll("[data-k]").forEach((i) => (o[i.dataset.k] = i.value));
        o.fields = [...el.querySelectorAll(".tk-frow")].map((r) => ({
          ref: r.dataset.ref, name: r.dataset.name, allowed: JSON.parse(r.dataset.allowed || "[]"),
          value: r.querySelector("[data-fv]").value, required: r.querySelector("[data-freq]").checked,
        }));
        return o;
      }).filter((c) => c.name.trim()),
    };
  };
  const bindCats = () => main.querySelectorAll(".tk-cat [data-a]").forEach((b) => (b.onclick = async () => {
    const el = b.closest(".tk-cat");
    if (b.dataset.a === "del") return el.remove();
    if (b.dataset.a === "delf") return b.closest(".tk-frow").remove();
    if (b.dataset.a === "loadf") {
      const out = el.querySelector("[data-impmsg]");
      const project = el.querySelector('[data-k="project"]').value.trim(), type = el.querySelector('[data-k="workItemType"]').value.trim();
      out.textContent = `Reading required fields of “${type}”…`;
      try {
        const defs = await api(`/admin/tickets/fields?project=${encodeURIComponent(project)}&type=${encodeURIComponent(type)}`);
        const list = el.querySelector("[data-flist]");
        list.querySelector("[data-none]")?.remove();
        const have = new Set([...list.querySelectorAll(".tk-frow")].map((r) => r.dataset.ref));
        list.insertAdjacentHTML("beforeend", defs.filter((d) => !have.has(d.ref)).map(fieldRow).join(""));
        bindCats();
        out.textContent = defs.length ? `${defs.length} required field${defs.length > 1 ? "s" : ""}: ${defs.map((d) => d.name).join(", ")}. Set defaults if useful, then Save.` : "No extra required fields for this type.";
      } catch (e) { out.textContent = e.message; }
      return;
    }
    if (b.dataset.a === "import") {
      const out = el.querySelector("[data-impmsg]");
      out.textContent = "Saving settings and reading the work item…";
      try {
        await api("/admin/tickets/settings", { method: "PUT", body: collect() });
        const w = await api(`/admin/tickets/import/${encodeURIComponent(el.querySelector("[data-imp]").value)}`, { method: "POST" });
        const set = (k, v) => { const i = el.querySelector(`[data-k="${k}"]`); if (i && v) i.value = v; };
        ["project", "workItemType", "areaPath", "iterationPath", "assignedTo", "tags", "parentId"].forEach((k) => set(k, w[k]));
        if (w.fields?.length) el.querySelector("[data-flist]").innerHTML = w.fields.map(fieldRow).join("");
        bindCats();
        if (!el.querySelector('[data-k="name"]').value) set("name", w.workItemType);
        out.textContent = `Copied from #${w.id} “${w.title.slice(0, 60)}” (${w.workItemType}${w.assignedToName ? `, ${w.assignedToName}` : ""}${w.parentId ? `, parent #${w.parentId}` : ""}). Review, then Save.`;
        loadTypes();
      } catch (e) { out.textContent = e.message; }
      return;
    }
    try { await api(`/admin/tickets/test-teams/${el.dataset.id}`, { method: "POST" }); msg("Test card sent — check the Teams channel."); }
    catch (e) { msg(e.message, true); }
  }));
  bindCats();
  const loadTypes = async () => {
    if (!st.adoReady) return;
    const projects = [...new Set([...main.querySelectorAll('[data-k="project"]')].map((i) => i.value.trim()).filter(Boolean))];
    const names = new Set();
    for (const p of projects) (await api(`/admin/tickets/types?project=${encodeURIComponent(p)}`).catch(() => [])).forEach((n) => names.add(n));
    $("#tkTypes").innerHTML = [...names].sort().map((n) => `<option value="${esc(n)}">`).join("");
  };
  loadTypes();
  $("#tkAddCat").onclick = () => { $("#tkCats").insertAdjacentHTML("beforeend", catEditor({})); bindCats(); };
  $("#tkSet").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/admin/tickets/settings", { method: "PUT", body: collect() }); toast("Ticket settings saved"); renderTickets(true); }
    catch (err) { msg(err.message, true); }
  };
  $("#tkTest").onclick = async () => {
    msg("Saving and testing…");
    try {
      await api("/admin/tickets/settings", { method: "PUT", body: collect() });
      const r = await api("/admin/tickets/test", { method: "POST" });
      msg(`Connected: ${r.project}.`); loadTypes();
    } catch (err) { msg(err.message, true); }
  };
}

// ---------------------------------------------------------------------------
// Deploy: push code into the Azure Repos folder the Jenkins pipeline builds
// ---------------------------------------------------------------------------
let DEPLOY = { files: [], tab: "upload", result: null };
const kb = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const b64 = (buf) => { let s = ""; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64Text = (b) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
const payload = () => DEPLOY.files.map((f) => (f.base64 != null ? { path: f.path, base64: f.base64 } : { path: f.path, content: f.content }));

async function renderDeploy(showSettings = false) {
  const st = await api("/admin/deploy/settings").catch((e) => ({ error: e.message }));
  main.innerHTML = `
    <div class="head"><div><h1>Deploy code</h1>
      <div class="muted">Upload or generate a page, push it into the build folder, then run the Jenkins pipeline.</div></div>
      <a class="btn" href="#/deploy/${showSettings ? "" : "settings"}">${icon(showSettings ? "x" : "gear")}${showSettings ? "Close settings" : "Settings"}</a></div>
    ${st.error ? `<div class="banner">${esc(st.error)}</div>` : ""}
    ${!st.error && !st.ready ? `<div class="banner">Connect Azure DevOps first: add the organization and token in <a href="#/tickets/settings">Tickets → Settings</a>, or a token with <b>Code: Read &amp; write</b> in <a href="#/deploy/settings">Deploy → Settings</a>.</div>` : ""}
    ${showSettings ? deploySettingsHtml(st) : ""}
    <div class="dp-flow">
      ${[["board", "Repository", st.repo, st.repoUrl], ["branch", "Branch", st.branch], ["folder", "Build folder", `${st.folder || ""}/`], ["rocket", "Pipeline", st.pipelineUrl ? "Jenkins job" : "not linked", st.pipelineUrl]]
        .map(([i, k, v, href], n) => `${n ? `<span class="dp-arrow">${icon("arrow")}</span>` : ""}<div class="dp-step">${icon(i)}<div><small>${k}</small>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(v || "—")}</a>` : `<b>${esc(v || "—")}</b>`}</div></div>`).join("")}
    </div>
    <div class="dp-grid">
      <section class="card dp-src">
        <div class="dp-tabs">
          <button type="button" class="tab ${DEPLOY.tab === "upload" ? "on" : ""}" data-tab="upload">${icon("upload")}Upload</button>
          <button type="button" class="tab ${DEPLOY.tab === "ai" ? "on" : ""}" data-tab="ai">${icon("spark")}Generate with AI</button>
        </div>
        <div id="dpUpload" ${DEPLOY.tab === "upload" ? "" : "hidden"}>
          <label class="dp-drop" id="dpDrop">${icon("upload")}<b>Drop files, a folder or a .zip here</b><span>or choose:</span>
            <span class="dp-pick"><button type="button" class="btn sm" id="dpPickFiles">Files</button><button type="button" class="btn sm" id="dpPickDir">Folder</button><button type="button" class="btn sm" id="dpPickZip">.zip</button></span></label>
          <input type="file" id="dpFiles" multiple hidden /><input type="file" id="dpDir" webkitdirectory multiple hidden /><input type="file" id="dpZip" accept=".zip" hidden />
        </div>
        <div id="dpAi" ${DEPLOY.tab === "ai" ? "" : "hidden"}>
          <textarea id="dpPrompt" rows="3" placeholder="e.g. A loan application journey for RHB SME: landing page, 3-step form (business details, documents, review) and a thank-you screen, RHB colours"></textarea>
          <div class="dp-row"><label class="muted"><input type="checkbox" id="dpRefine" ${DEPLOY.files.length ? "checked" : "disabled"}> Change the files below instead of starting fresh</label>
            <button type="button" class="btn primary" id="dpGen">${icon("spark")}Generate</button></div>
          <div class="status" id="dpGenMsg"></div>
        </div>
        <div class="dp-staged">
          <div class="dp-staged-h"><b>Files to push</b><span class="muted" id="dpCount"></span>${DEPLOY.files.length ? `<button type="button" class="linkish" id="dpClear">Clear</button>` : ""}</div>
          <div id="dpList"></div>
          <div id="dpPlan" class="dp-plan"></div>
        </div>
        <div class="dp-foot">
          <input id="dpMsg" class="input" placeholder="Commit message, e.g. RHB SME loan journey v2" maxlength="300" />
          <button type="button" class="btn primary" id="dpPush" ${DEPLOY.files.length && st.ready ? "" : "disabled"}>${icon("rocket")}Push to Azure Repo</button>
        </div>
        <div id="dpResult"></div>
      </section>
      <aside class="dp-side">
        <section class="panel"><div class="panel-h"><h3>${icon("folder")}In ${esc(st.folder || "folder")}/ now</h3><span class="muted" id="dpRepoCount"></span></div>
          <div class="panel-b" id="dpRepo"><p class="empty">${st.ready ? "Loading…" : "Not connected"}</p></div></section>
        <section class="panel"><div class="panel-h"><h3>${icon("clock")}Recent pushes</h3></div><div class="panel-b" id="dpHist"></div></section>
      </aside>
    </div>`;
  paintIcons(main);
  if (showSettings) bindDeploySettings();
  bindDeploy(st);
  drawStaged(st);
  if (DEPLOY.result) showDeployResult(DEPLOY.result);
  if (st.ready) loadRepoSide(st);
  api("/admin/deploy/history").then((h) => {
    $("#dpHist").innerHTML = h.length ? h.slice(0, 8).map((x) => `<div class="dp-hist"><a href="${esc(x.commitUrl)}" target="_blank" rel="noopener"><code>${esc((x.commitId || "").slice(0, 8))}</code></a><span>${esc(x.message || "Deploy")}<small>${esc(x.by)} · ${new Date(x.at).toLocaleString()} · ${x.files} file${x.files === 1 ? "" : "s"}${x.removed ? `, ${x.removed} removed` : ""}</small></span></div>`).join("") : `<p class="empty">No pushes yet.</p>`;
  }).catch(() => {});
}

async function loadRepoSide(st) {
  try {
    const r = await api("/admin/deploy/status");
    $("#dpRepoCount").textContent = r.files.length;
    $("#dpRepo").innerHTML = `${r.commit ? `<div class="dp-commit">Last change <code>${esc(r.commit.short)}</code> ${esc((r.commit.message || "").split("\n")[0])}<small>${esc(r.commit.author || "")} · ${r.commit.date ? new Date(r.commit.date).toLocaleString() : ""}</small></div>` : ""}
      ${r.files.length ? `<ul class="dp-files">${r.files.map((f) => `<li>${esc(f)}${r.keep.includes(f) ? ` <span class="pill ready">kept</span>` : ""}</li>`).join("")}</ul>` : `<p class="empty">Empty — the first push creates it.</p>`}`;
  } catch (e) {
    $("#dpRepo").innerHTML = `<p class="status err">${esc(e.message)}</p>`;
  }
}

let planTimer;
function drawStaged(st) {
  const list = $("#dpList");
  if (!list) return;
  $("#dpCount").textContent = DEPLOY.files.length ? `${DEPLOY.files.length} · ${kb(DEPLOY.files.reduce((n, f) => n + f.size, 0))}` : "";
  list.innerHTML = DEPLOY.files.length
    ? `<ul class="dp-files staged">${DEPLOY.files.map((f, i) => `<li><button type="button" class="linkish" data-edit="${i}" title="View / edit">${esc(f.path)}</button><small>${kb(f.size)}</small><button type="button" class="icon-btn" data-rm="${i}" title="Remove">${icon("x")}</button></li>`).join("")}</ul>`
    : `<p class="empty">Nothing yet — upload files or generate them.</p>`;
  paintIcons(list);
  list.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { DEPLOY.files.splice(Number(b.dataset.rm), 1); renderDeploy(); }));
  list.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => editStaged(Number(b.dataset.edit))));
  const push = $("#dpPush");
  if (push) push.disabled = !(DEPLOY.files.length && st.ready);
  clearTimeout(planTimer);
  $("#dpPlan").innerHTML = "";
  if (DEPLOY.files.length && st.ready) planTimer = setTimeout(async () => {
    try {
      const p = await api("/admin/deploy/preview", { method: "POST", body: { files: payload() } });
      const c = p.plan;
      $("#dpPlan").innerHTML = `<div class="dp-chips">${[["add", "New", c.add], ["replace", "Replace", c.replace], ["remove", "Delete", c.remove], ["keep", "Keep", c.keep]]
        .map(([k, l, a]) => `<span class="dp-chip ${k}" title="${esc(a.join("\n"))}"><b>${a.length}</b>${l}</span>`).join("")}</div>
        ${p.missingDockerfile ? `<div class="status err">No Dockerfile in the folder or the upload — the image build will fail.</div>` : ""}`;
    } catch (e) { $("#dpPlan").innerHTML = `<div class="status err">${esc(e.message)}</div>`; }
  }, 400);
}

function editStaged(i) {
  const f = DEPLOY.files[i];
  let text = f.content;
  if (text == null) { try { text = fromB64Text(f.base64); } catch { text = null; } }
  if (text == null || /\.(zip|png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf)$/i.test(f.path)) return toast("Binary file — remove and re-upload to change it");
  dialog(`<h2>${esc(f.path)}</h2><textarea id="dpEdit" rows="22" class="mono" spellcheck="false">${esc(text)}</textarea>
    <div class="dlg-foot"><button class="btn" type="button" onclick="document.getElementById('dlg').close()">Cancel</button><button class="btn primary" type="button" id="dpEditSave">Save</button></div>`);
  $("#dpEditSave").onclick = () => {
    const v = $("#dpEdit").value;
    DEPLOY.files[i] = { path: f.path, content: v, size: new Blob([v]).size };
    $("#dlg").close();
    renderDeploy();
  };
}

async function stageFiles(fileList) {
  const add = [];
  for (const file of fileList) {
    const rel = file.webkitRelativePath || file.relPath || file.name;
    add.push({ path: rel, base64: b64(await file.arrayBuffer()), size: file.size });
  }
  const byPath = new Map(DEPLOY.files.map((f) => [f.path, f]));
  add.forEach((f) => byPath.set(f.path, f));
  DEPLOY.files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
  DEPLOY.result = null;
  renderDeploy();
}

// Walk a dropped folder (DataTransferItem.webkitGetAsEntry).
async function droppedFiles(dt) {
  const out = [];
  const walk = (entry, prefix) => new Promise((resolve) => {
    if (entry.isFile) entry.file((f) => { f.relPath = prefix + f.name; out.push(f); resolve(); }, resolve);
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      const all = [];
      const next = () => reader.readEntries(async (ents) => {
        if (!ents.length) { for (const e of all) await walk(e, `${prefix}${entry.name}/`); resolve(); }
        else { all.push(...ents); next(); }
      }, resolve);
      next();
    } else resolve();
  });
  const entries = [...dt.items].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files];
  for (const e of entries) await walk(e, "");
  return out;
}

function bindDeploy(st) {
  main.querySelectorAll(".dp-tabs [data-tab]").forEach((b) => (b.onclick = () => { DEPLOY.tab = b.dataset.tab; renderDeploy(); }));
  $("#dpClear")?.addEventListener("click", () => { DEPLOY.files = []; DEPLOY.result = null; renderDeploy(); });
  const drop = $("#dpDrop");
  if (drop) {
    $("#dpPickFiles").onclick = (e) => { e.preventDefault(); $("#dpFiles").click(); };
    $("#dpPickDir").onclick = (e) => { e.preventDefault(); $("#dpDir").click(); };
    $("#dpPickZip").onclick = (e) => { e.preventDefault(); $("#dpZip").click(); };
    for (const id of ["dpFiles", "dpDir", "dpZip"]) $(`#${id}`).onchange = (e) => stageFiles([...e.target.files]).catch(fail);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = async (e) => { e.preventDefault(); drop.classList.remove("over"); stageFiles(await droppedFiles(e.dataTransfer)).catch(fail); };
  }
  $("#dpGen")?.addEventListener("click", async () => {
    const prompt = $("#dpPrompt").value.trim();
    if (!prompt) return $("#dpPrompt").focus();
    const btn = $("#dpGen"); btn.disabled = true; btn.textContent = "Generating…";
    $("#dpGenMsg").className = "status"; $("#dpGenMsg").textContent = "Writing the code — this can take up to a minute.";
    try {
      const refine = $("#dpRefine").checked;
      const current = refine ? DEPLOY.files.filter((f) => f.size < 60000).map((f) => ({ path: f.path, content: f.content ?? (() => { try { return fromB64Text(f.base64); } catch { return ""; } })() })) : [];
      const r = await api("/admin/deploy/generate", { method: "POST", body: { prompt, current } });
      const byPath = new Map((refine ? DEPLOY.files : []).map((f) => [f.path, f]));
      r.files.forEach((f) => byPath.set(f.path, { path: f.path, content: f.content, size: new Blob([f.content]).size }));
      DEPLOY.files = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
      DEPLOY.result = null;
      if (!$("#dpMsg").value && r.summary) DEPLOY.msg = r.summary;
      toast(`Generated ${r.files.length} file${r.files.length === 1 ? "" : "s"}`);
      await renderDeploy();
      if (DEPLOY.msg) $("#dpMsg").value = DEPLOY.msg;
    } catch (e) { $("#dpGenMsg").className = "status err"; $("#dpGenMsg").textContent = e.message; btn.disabled = false; btn.innerHTML = `${icon("spark")}Generate`; }
  });
  $("#dpPush").onclick = () => doPush(false);
}

async function doPush(confirm) {
  const btn = $("#dpPush");
  const message = $("#dpMsg").value.trim();
  btn.disabled = true; btn.textContent = "Pushing…";
  try {
    const r = await api("/admin/deploy/push", { method: "POST", body: { files: payload(), message, confirm } });
    DEPLOY.result = r; DEPLOY.files = []; DEPLOY.msg = "";
    toast(`Pushed ${r.short} to ${r.target.split(" / ").slice(-1)[0]}`);
    renderDeploy();
  } catch (e) {
    btn.disabled = false; btn.innerHTML = `${icon("rocket")}Push to Azure Repo`;
    if (e.status === 409 && e.data?.needsConfirm) return confirmOverwrite(e.data.plan);
    fail(e);
  }
}

function confirmOverwrite(plan) {
  const group = (cls, title, a) => (a.length ? `<div class="dp-pgroup ${cls}"><b>${title} (${a.length})</b><ul>${a.slice(0, 60).map((p) => `<li>${esc(p)}</li>`).join("")}${a.length > 60 ? `<li>… ${a.length - 60} more</li>` : ""}</ul></div>` : "");
  dialog(`<h2>Replace the code in the build folder?</h2>
    <p class="muted">The folder already has code. Pushing replaces it in one commit so the image builds only your new files.</p>
    <div class="dp-pgroups">${group("remove", "Deleted", plan.remove)}${group("replace", "Overwritten", plan.replace)}${group("add", "Added", plan.add)}${group("keep", "Kept as is", plan.keep)}</div>
    <div class="dlg-foot"><button class="btn" type="button" onclick="document.getElementById('dlg').close()">Cancel</button><button class="btn danger" type="button" id="dpConfirm">${icon("rocket")}Overwrite &amp; push</button></div>`);
  paintIcons($("#dlg"));
  $("#dpConfirm").onclick = () => { $("#dlg").close(); doPush(true); };
}

function showDeployResult(r) {
  const box = $("#dpResult");
  if (!box) return;
  box.innerHTML = `<div class="dp-done">${icon("tick")}<div><b>Pushed commit <a href="${esc(r.commitUrl)}" target="_blank" rel="noopener"><code>${esc(r.short)}</code></a></b>
    <small>${r.plan.add.length} added · ${r.plan.replace.length} replaced · ${r.plan.remove.length} deleted${r.plan.keep.length ? ` · kept ${esc(r.plan.keep.join(", "))}` : ""}</small></div>
    <span class="dp-done-act">${r.canTrigger ? `<button type="button" class="btn primary sm" id="dpRun">${icon("rocket")}Run pipeline</button>` : ""}${r.pipelineUrl ? `<a class="btn sm" href="${esc(r.pipelineUrl)}" target="_blank" rel="noopener">${icon("ext")}Open Jenkins</a>` : `<a class="btn sm" href="#/deploy/settings">Link Jenkins job</a>`}</span></div>`;
  paintIcons(box);
  $("#dpRun")?.addEventListener("click", async (e) => {
    e.target.disabled = true;
    try { await api("/admin/deploy/trigger", { method: "POST" }); toast("Pipeline started in Jenkins"); }
    catch (err) { fail(err); e.target.disabled = false; }
  });
}

function deploySettingsHtml(st) {
  return `<form class="card tk-settings" id="dpSet">
    <h3>${icon("board")}Target repository</h3>
    <div class="tk-grid two">
      <label class="field"><span>Project</span><input name="project" value="${esc(st.project || "")}" placeholder="PRESALES - DEMO SHELL" /></label>
      <label class="field"><span>Repository</span><input name="repo" value="${esc(st.repo || "")}" placeholder="PRESALES - DEMO SHELL" /></label>
      <label class="field"><span>Branch</span><input name="branch" value="${esc(st.branch || "")}" placeholder="main" /></label>
      <label class="field"><span>Build folder</span><input name="folder" value="${esc(st.folder || "")}" placeholder="DigitalLead" /></label>
      <label class="field"><span>Always keep (comma-separated)</span><input name="keep" value="${esc((st.keep || []).join(", "))}" placeholder="Dockerfile, nginx.conf.template" /></label>
      <label class="field"><span>Code token (optional)</span><input name="pat" type="password" value="${esc(st.pat || "")}" placeholder="${st.usesTicketsToken ? "Using the Tickets token" : ""}" autocomplete="off" /></label>
    </div>
    <div class="help muted">Organization <b>${esc(st.org || "—")}</b> comes from Tickets settings. The token needs <b>Code: Read &amp; write</b> — if the Tickets token only has Work Items, create one with Code added and paste it here.</div>
    <h3>${icon("rocket")}Jenkins pipeline</h3>
    <div class="tk-grid two">
      <label class="field"><span>Job link</span><input name="pipelineUrl" value="${esc(st.pipelineUrl || "")}" placeholder="https://jenkins…/job/digital-lead-image" /></label>
      <label class="field"><span>Jenkins user (optional)</span><input name="jenkinsUser" value="${esc(st.jenkinsUser || "")}" autocomplete="off" /></label>
      <label class="field"><span>Jenkins API token (optional)</span><input name="jenkinsToken" type="password" value="${esc(st.jenkinsToken || "")}" autocomplete="off" /></label>
    </div>
    <div class="help muted">With user + API token, “Run pipeline” starts the job right after a push. Jenkins must be reachable from the internet for that; otherwise “Open Jenkins” takes you to the job to click Build.</div>
    <div class="tk-foot"><span class="status" id="dpSetMsg"></span><button class="btn primary" type="submit">Save settings</button></div>
  </form>`;
}
function bindDeploySettings() {
  $("#dpSet").onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try { await api("/admin/deploy/settings", { method: "PUT", body }); toast("Deploy settings saved"); location.hash = "#/deploy"; }
    catch (err) { $("#dpSetMsg").className = "status err"; $("#dpSetMsg").textContent = err.message; }
  };
}

function route() {
  const [, page = "", id] = location.hash.split("/");
  if (ME?.mustChangePassword && page !== "account") { location.hash = "#/account"; return; }
  document.body.classList.remove("nav-open");
  closeDrawer();
  const nav = page === "m" ? "meetings" : page || "home";
  document.querySelectorAll("#nav a[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
  window.scrollTo(0, 0);
  if (page === "m" && id) renderMeeting(id);
  else if (page === "record") renderRecorder();
  else if (page === "meetings") renderMeetings();
  else if (page === "tasks") renderTasks("task");
  else if (page === "followups") renderTasks("followup");
  else if (page === "team") renderTeam();
  else if (page === "tickets") renderTickets(id === "settings");
  else if (page === "deploy" && isAdmin()) renderDeploy(id === "settings");
  else if (page === "actions") renderActions();
  else if (page === "account") renderAccount();
  else renderHome();
}
window.addEventListener("hashchange", route);

const me = await api("/me").catch(() => null); // on 401 the login screen is shown
if (me) await boot(me);

async function boot(me) {
  ME = me.user;
  $("#whoami").hidden = !me.authEnabled;
  $("#meName").textContent = ME.name || ME.username;
  $("#meRole").textContent = ME.role === "admin" ? "Admin" : "Member";
  $("#meAvatar").outerHTML = avatar(ME.name || ME.username, "");
  $("#teamLink").hidden = !isAdmin();
  $("#deployLink").hidden = !isAdmin();
  [CONFIG, MEMBERS] = await Promise.all([api("/config"), api("/team/members").catch(() => [{ id: ME.id, name: ME.name || ME.username, username: ME.username }])]);
  refreshList().catch(() => {});
  refreshCounts();
  refreshActionsBadge();
  route();
}
