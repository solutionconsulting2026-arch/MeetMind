// Meeting detection without any bot or Teams admin rights:
//  1. Windows: which apps are using the microphone right now (Windows privacy registry,
//     the same data behind the "app is using your microphone" tray icon).
//  2. Open window titles (Teams meeting window, Zoom Meeting, Google Meet tab, Webex).
//  3. Your calendar: a meeting window whose title matches a meeting scheduled now.
const { desktopCapturer } = require("electron");
const { execFile } = require("node:child_process");

const PLATFORMS = {
  teams: {
    label: "Teams",
    mic: /teams/i, // MSTeams_8wekyb3d8bbwe (new Teams) or ...#Teams.exe (classic)
    app: /microsoft teams/i,
    meetingTitle: /(meeting|call with|\bcall\b|meeting compact view|screen sharing toolbar)/i,
    notMeeting: /^(chat|activity|calendar|calls|teams|files|apps|onedrive|help|search|settings|notifications|copilot|people|planner)\b/i,
  },
  zoom: { label: "Zoom", mic: /zoom/i, app: /zoom/i, meetingTitle: /^zoom (meeting|webinar)|zoom meeting/i, notMeeting: /^zoom workplace$|^zoom$/i },
  meet: { label: "Google Meet", mic: null, app: /\bmeet\b/i, meetingTitle: /^meet\s*[-–]\s*[a-z]{3}-[a-z]{4}-[a-z]{3}|^meet\s*[-–]/i, notMeeting: /^$/ },
  webex: { label: "Webex", mic: /webex|ciscocollab/i, app: /webex/i, meetingTitle: /webex meeting|meeting/i, notMeeting: /^webex$/i },
};

function micUsersWindows() {
  if (process.platform !== "win32") return Promise.resolve([]);
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";
  return new Promise((resolve) => {
    execFile("reg", ["query", key, "/s"], { windowsHide: true, maxBuffer: 4 << 20 }, (err, out) => {
      if (err) return resolve([]);
      const active = [];
      let current = null;
      for (const line of out.split(/\r?\n/)) {
        if (line.startsWith("HKEY_")) current = line.trim();
        else if (current && /LastUsedTimeStop\s+REG_QWORD\s+0x0\s*$/.test(line)) active.push(current.split("\\").pop());
      }
      resolve(active.filter((k) => !/meetmind|electron/i.test(k)));
    });
  });
}

async function windowTitles() {
  try {
    const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
    return sources.map((s) => s.name).filter((n) => n && !/^meetmind/i.test(n));
  } catch {
    return [];
  }
}

const words = (s) => (s || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2);
function titleMatchesSubject(title, subject) {
  const sw = words(subject);
  if (!sw.length) return false;
  const tw = new Set(words(title));
  return sw.filter((w) => tw.has(w)).length / sw.length >= 0.6;
}

// Returns { active, platform, label, title, evidence[] } for the strongest current meeting signal.
async function scan(enabled, eventsNow = []) {
  const [mics, titles] = await Promise.all([micUsersWindows(), windowTitles()]);
  let best = null;
  for (const [id, p] of Object.entries(PLATFORMS)) {
    if (!enabled[id]) continue;
    const evidence = [];
    const micOn = p.mic && mics.some((k) => p.mic.test(k));
    if (micOn) evidence.push("microphone in use");
    const appTitles = titles.filter((t) => p.app.test(t) || (id === "meet" && /meet\.google|^meet\s*[-–]/i.test(t)));
    const strip = (t) => t.replace(/\s*[|–-]\s*microsoft teams.*$/i, "").replace(/\s*[-–]\s*(google chrome|microsoft​? edge|firefox|brave|arc|safari).*$/i, "").trim();
    let title = "";
    for (const t of appTitles) {
      const core = strip(t);
      const calHit = eventsNow.find((e) => titleMatchesSubject(core, e.subject));
      if (calHit) { title = core; evidence.push(`window matches calendar: “${calHit.subject}”`); break; }
      if (p.meetingTitle.test(core) && !p.notMeeting.test(core)) { title = core; evidence.push(`meeting window: “${core}”`); break; }
    }
    // Need either the mic signal (Windows) or a meeting-looking window.
    const active = micOn || Boolean(title);
    if (active && (!best || evidence.length > best.evidence.length))
      best = { active, platform: id, label: p.label, title: title || (appTitles[0] ? strip(appTitles[0]) : ""), evidence };
  }
  return best || { active: false, evidence: [] };
}

module.exports = { scan, titleMatchesSubject, PLATFORMS };
