// Calendar: Outlook/Teams meetings via (a) the Outlook app on this Windows PC — no setup,
// no admin; (b) a published ICS link; or (c) Microsoft 365 sign-in with your own Entra app ID.
const { net, shell } = require("electron");
const http = require("node:http");
const crypto = require("node:crypto");
const ical = require("node-ical");
const settings = require("./settings");
const { titleMatchesSubject } = require("./detect");

const LINK = /(https:\/\/(?:teams\.microsoft\.com\/(?:l\/meetup-join|l\/meet|meet)\/|teams\.live\.com\/meet|[\w.-]*zoom\.us\/[jw]|meet\.google\.com|[\w.-]*webex\.com\/(?:meet|join|[\w.-]+\/j\.php))[^\s"<>)\]]*)/i;
const platformOf = (url = "", hint = "") =>
  /teams/i.test(url) || /teams/i.test(hint) ? "Teams" : /zoom/i.test(url) ? "Zoom" : /meet\.google/i.test(url) ? "Google Meet" : /webex/i.test(url) ? "Webex" : "";
const val = (v) => (v == null ? "" : typeof v === "object" ? v.val ?? v.params?.CN ?? "" : String(v));
const person = (p) => {
  if (!p) return "";
  if (typeof p === "string") return p.replace(/^mailto:/i, "");
  return (p.params?.CN || String(p.val || "").replace(/^mailto:/i, "")).replace(/^"|"$/g, "");
};

// ---- ICS -------------------------------------------------------------------------
async function fromIcs(url, from, to) {
  const r = await net.fetch(url.replace(/^webcal:/i, "https:"));
  if (!r.ok) throw new Error(`Calendar link returned ${r.status}`);
  const data = ical.sync.parseICS(await r.text());
  const out = [];
  for (const ev of Object.values(data)) {
    if (ev.type !== "VEVENT" || ev.recurrenceid) continue; // overrides come through expansion
    let instances;
    try {
      instances = ev.rrule
        ? ical.expandRecurringEvent(ev, { from, to, expandOngoing: true })
        : [{ start: ev.start, end: ev.end || ev.start, event: ev, isFullDay: ev.datetype === "date" }];
    } catch {
      continue;
    }
    for (const inst of instances) {
      const e = inst.event || ev;
      const start = new Date(inst.start), end = new Date(inst.end || inst.start);
      if (inst.isFullDay || end < from || start > to || /cancel/i.test(val(e.status))) continue;
      const blob = [val(e["MICROSOFT-SKYPETEAMSMEETINGURL"]), val(e["X-MICROSOFT-SKYPETEAMSMEETINGURL"]), val(e.location), val(e.description), val(e.url)].join(" ");
      const joinUrl = blob.match(LINK)?.[1] || "";
      const att = [].concat(e.attendee || []).map(person).filter(Boolean);
      out.push({
        id: `ics:${e.uid}:${start.toISOString()}`,
        subject: val(e.summary) || "(no title)",
        start: start.toISOString(),
        end: end.toISOString(),
        organizer: person(e.organizer),
        attendees: att,
        joinUrl,
        platform: platformOf(joinUrl, blob),
        source: "ics",
      });
    }
  }
  return out;
}

// ---- Outlook desktop on this PC (Windows, classic Outlook) -------------------------------
// Reads the default calendar through Outlook's own COM interface: whatever account Outlook
// is signed in to, with no app registration or IT approval.
const OUTLOOK_PS = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
try { $o = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { $o = New-Object -ComObject Outlook.Application }
$ns = $o.GetNamespace('MAPI')
$from = [datetime]::Parse($env:MM_FROM); $to = [datetime]::Parse($env:MM_TO)
$us = [Globalization.CultureInfo]::GetCultureInfo('en-US')
$out = New-Object System.Collections.ArrayList
$seen = @{}
function Add-Appt($a) {
  if ($a.AllDayEvent -or $a.MeetingStatus -eq 5 -or $a.MeetingStatus -eq 7) { return }
  if ($a.End -lt $from -or $a.Start -gt $to) { return }
  $k = [string]$a.GlobalAppointmentID + '|' + $a.Start.ToString('o')
  if ($seen.ContainsKey($k)) { return }; $seen[$k] = 1
  $body = ''; $link = ''
  try {
    $full = [string]$a.Location + ' ' + [string]$a.Body
    $m = [regex]::Match($full, 'https://(teams\\.microsoft\\.com/(l/meetup-join|l/meet|meet)/|teams\\.live\\.com/meet|[\\w.-]*zoom\\.us/[jw]|meet\\.google\\.com|[\\w.-]*webex\\.com/)[^\\s"<>\\)\\]]*')
    if ($m.Success) { $link = $m.Value }
    $body = [string]$a.Body; if ($body.Length -gt 6000) { $body = $body.Substring(0, 6000) }
  } catch {}
  [void]$out.Add([pscustomobject]@{ uid = $a.GlobalAppointmentID; subject = $a.Subject; start = $a.Start.ToUniversalTime().ToString('o'); end = $a.End.ToUniversalTime().ToString('o'); organizer = $a.Organizer; attendees = $a.RequiredAttendees; location = $a.Location; body = $body; link = $link })
  $script:found++
}
$stores = New-Object System.Collections.ArrayList
$folders = @()
foreach ($st in $ns.Stores) { try { $folders += ,@($st.DisplayName, $st.GetDefaultFolder(9)) } catch {} }
if (-not $folders.Count) { $folders = ,@('Default', $ns.GetDefaultFolder(9)) }
foreach ($pair in $folders) {
  $name = [string]$pair[0]; $folder = $pair[1]; $script:found = 0; $err = ''; $total = -1; $how = ''
  try { $total = $folder.Items.Count } catch {}
  # 1) Restricted view with recurrences expanded. With IncludeRecurrences, Outlook only walks the
  #    collection correctly through GetFirst/GetNext (foreach returns nothing).
  foreach ($fmt in @($from.ToString('g') + '|' + $to.ToString('g'), $from.ToString('MM/dd/yyyy hh:mm tt', $us) + '|' + $to.ToString('MM/dd/yyyy hh:mm tt', $us))) {
    if ($script:found -gt 0) { break }
    $f, $t = $fmt.Split('|')
    try {
      $items = $folder.Items; $items.Sort('[Start]'); $items.IncludeRecurrences = $true
      $r = $items.Restrict("[Start] <= '" + $t + "' AND [End] >= '" + $f + "'")
      $a = $r.GetFirst(); $n = 0
      while ($a -ne $null -and $n -lt 500) { $n++; try { Add-Appt $a } catch {}; $a = $r.GetNext() }
      $how = 'restrict'
    } catch { $err = $_.Exception.Message }
  }
  # 2) Fallback: walk every item; expand recurring ones day by day.
  if ($script:found -eq 0 -and $total -gt 0) {
    try {
      $items = $folder.Items; $n = 0
      $a = $items.GetFirst()
      while ($a -ne $null -and $n -lt 20000) {
        $n++
        try {
          if ($a.IsRecurring) {
            $p = $a.GetRecurrencePattern()
            if ($p.PatternEndDate -ge $from.Date -and $p.PatternStartDate -le $to) {
              for ($d = $from.Date; $d -le $to; $d = $d.AddDays(1)) {
                try { Add-Appt ($p.GetOccurrence($d.Add($a.Start.TimeOfDay))) } catch {}
              }
            }
          } else { Add-Appt $a }
        } catch {}
        $a = $items.GetNext()
      }
      $how = 'scan'; $err = ''
    } catch { $err = $_.Exception.Message }
  }
  [void]$stores.Add([pscustomobject]@{ name = $name; count = $script:found; total = $total; how = $how; error = $err })
}
ConvertTo-Json -InputObject ([pscustomobject]@{ items = @($out); stores = @($stores) }) -Compress -Depth 4
`;
function fromOutlook(from, to) {
  if (process.platform !== "win32" || settings.load().calendar.useOutlook === false) return Promise.resolve([]);
  const { execFile } = require("node:child_process");
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", OUTLOOK_PS],
      { env: { ...process.env, MM_FROM: from.toISOString(), MM_TO: to.toISOString() }, timeout: 60e3, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message);
          return reject(new Error(/80040154|Class not registered|ComObject/i.test(msg)
            ? "Outlook on this PC: classic Outlook isn't installed (the new Outlook can't be read) — use the calendar link instead"
            : `Outlook on this PC: ${msg.split(/\r?\n/).find(Boolean) || "not available"}`));
        }
        try { resolve(parseOutlook(stdout)); } catch (e) { reject(new Error(`Outlook on this PC: ${e.message}`)); }
      });
  });
}
let outlookInfo = "";
function parseOutlook(text) {
  const parsed = JSON.parse(String(text).trim() || "[]");
  const rows = Array.isArray(parsed) ? parsed : [].concat(parsed?.items || []);
  const stores = Array.isArray(parsed) ? [] : [].concat(parsed?.stores || []);
  outlookInfo = stores.length ? `Outlook calendars read: ${stores.map((x) => `${x.name} (${x.count} this week${x.total >= 0 ? ` · ${x.total} items in calendar` : ""}${x.error ? ` · ${x.error}` : ""})`).join(", ")}` : "";
  const seen = new Set();
  return rows.filter((a) => { const k = `${a.uid}|${a.start}`; return seen.has(k) ? false : seen.add(k); }).map((a) => {
    const blob = [a.location, a.body].join(" ");
    const joinUrl = (a.link && LINK.test(a.link) ? a.link : "") || blob.match(LINK)?.[1] || "";
    return {
      id: `outlook:${a.uid}:${a.start}`,
      subject: a.subject || "(no title)",
      start: new Date(a.start).toISOString(),
      end: new Date(a.end || a.start).toISOString(),
      organizer: a.organizer || "",
      attendees: String(a.attendees || "").split(";").map((x) => x.trim()).filter(Boolean),
      joinUrl,
      platform: platformOf(joinUrl, blob),
      source: "outlook",
    };
  });
}

// ---- Microsoft 365 (Graph) -------------------------------------------------------------
const SCOPES = "offline_access openid profile User.Read Calendars.Read";
const authority = () => `https://login.microsoftonline.com/${settings.load().calendar.msTenant || "organizations"}/oauth2/v2.0`;

async function tokenRequest(form) {
  const r = await net.fetch(`${authority()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: settings.load().calendar.msClientId, scope: SCOPES, ...form }).toString(),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description?.split("\r\n")[0] || j.error || `token error ${r.status}`);
  settings.secret("msRefresh", j.refresh_token || settings.secret("msRefresh"));
  settings.secret("msAccess", { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 });
  return j.access_token;
}

// Interactive sign-in: system browser + loopback redirect (PKCE, no client secret).
function connectMicrosoft() {
  const { msClientId } = settings.load().calendar;
  if (!msClientId) return Promise.reject(new Error("Enter your Microsoft app (client) ID first."));
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(12).toString("hex");
  return new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      const u = new URL(req.url, "http://localhost");
      if (!u.searchParams.has("code") && !u.searchParams.has("error")) return res.end();
      const done = (html) => res.end(`<html><body style="font-family:system-ui;padding:40px">${html}<p>You can close this tab.</p></body></html>`);
      try {
        if (u.searchParams.get("state") !== state) throw new Error("state mismatch");
        if (u.searchParams.get("error")) throw new Error(u.searchParams.get("error_description") || u.searchParams.get("error"));
        const redirect_uri = `http://localhost:${srv.address().port}`;
        const access = await tokenRequest({ grant_type: "authorization_code", code: u.searchParams.get("code"), redirect_uri, code_verifier: verifier });
        const me = await (await net.fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", { headers: { Authorization: `Bearer ${access}` } })).json();
        settings.save({ calendar: { ...settings.load().calendar, msAccount: me.mail || me.userPrincipalName || me.displayName } });
        done("<h2>✅ MeetMind is connected to your Microsoft 365 calendar.</h2>");
        resolve(me);
      } catch (e) {
        done(`<h2>Sign-in failed</h2><p>${String(e.message).replace(/</g, "&lt;")}</p>`);
        reject(e);
      } finally {
        setTimeout(() => srv.close(), 500);
      }
    });
    srv.listen(0, "127.0.0.1", () => {
      const q = new URLSearchParams({
        client_id: msClientId, response_type: "code", redirect_uri: `http://localhost:${srv.address().port}`, response_mode: "query",
        scope: SCOPES, state, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
      });
      shell.openExternal(`${authority()}/authorize?${q}`);
    });
    setTimeout(() => { srv.close(); reject(new Error("Sign-in timed out")); }, 5 * 60 * 1000);
  });
}
function disconnectMicrosoft() {
  settings.secret("msRefresh", null);
  settings.secret("msAccess", null);
  settings.save({ calendar: { ...settings.load().calendar, msAccount: "" } });
}
async function graphToken() {
  const cached = settings.secret("msAccess");
  if (cached?.token && cached.exp > Date.now()) return cached.token;
  const refresh = settings.secret("msRefresh");
  if (!refresh) return null;
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
}
async function fromGraph(from, to) {
  const token = await graphToken();
  if (!token) return [];
  const q = new URLSearchParams({
    startDateTime: from.toISOString(), endDateTime: to.toISOString(), $top: "200", $orderby: "start/dateTime",
    $select: "id,subject,start,end,organizer,attendees,isOnlineMeeting,onlineMeeting,onlineMeetingProvider,isCancelled,isAllDay,location,bodyPreview",
  });
  const r = await net.fetch(`https://graph.microsoft.com/v1.0/me/calendarView?${q}`, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="UTC"' } });
  if (!r.ok) throw new Error(`Microsoft calendar returned ${r.status}`);
  const { value = [] } = await r.json();
  return value.filter((e) => !e.isCancelled && !e.isAllDay).map((e) => {
    const joinUrl = e.onlineMeeting?.joinUrl || `${e.location?.displayName || ""} ${e.bodyPreview || ""}`.match(LINK)?.[1] || "";
    return {
      id: `ms:${e.id}`,
      subject: e.subject || "(no title)",
      start: new Date(`${e.start.dateTime}Z`).toISOString(),
      end: new Date(`${e.end.dateTime}Z`).toISOString(),
      organizer: e.organizer?.emailAddress?.name || e.organizer?.emailAddress?.address || "",
      attendees: (e.attendees || []).map((a) => a.emailAddress?.name || a.emailAddress?.address).filter(Boolean),
      joinUrl,
      platform: e.onlineMeetingProvider === "teamsForBusiness" ? "Teams" : platformOf(joinUrl),
      source: "microsoft",
    };
  });
}

// ---- Combined ------------------------------------------------------------------------
let events = [];
let lastError = "";
let lastSync = 0;
async function sync() {
  const now = new Date();
  const from = new Date(now); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - 1);
  const to = new Date(from); to.setDate(to.getDate() + 9); // yesterday .. next week
  const cal = settings.load().calendar;
  const jobs = [fromOutlook(from, to), ...cal.icsUrls.filter(Boolean).map((u) => fromIcs(u, from, to)), fromGraph(from, to)];
  const results = await Promise.allSettled(jobs);
  const errors = results.filter((r) => r.status === "rejected").map((r) => r.reason.message);
  const all = results.filter((r) => r.status === "fulfilled").flatMap((r) => r.value);
  // De-duplicate the same meeting seen in two sources.
  const seen = new Set();
  events = all.sort((a, b) => a.start.localeCompare(b.start)).filter((e) => {
    const k = `${e.subject.toLowerCase()}|${e.start}`;
    return seen.has(k) ? false : seen.add(k);
  });
  lastError = errors.join("; ");
  lastSync = Date.now();
  return events;
}
const outlookOn = () => process.platform === "win32" && settings.load().calendar.useOutlook !== false;
const connected = () => Boolean(outlookOn() || settings.load().calendar.icsUrls.some(Boolean) || settings.secret("msRefresh"));
const list = () => events;
const status = () => ({ connected: connected(), lastSync, lastError, msAccount: settings.load().calendar.msAccount, count: events.length, info: outlookOn() ? outlookInfo : "" });

// Meetings happening around now (from 15 min before start to 15 min after end).
function current(at = Date.now()) {
  return events.filter((e) => Date.parse(e.start) - 15 * 60e3 <= at && at <= Date.parse(e.end) + 15 * 60e3);
}
// Best calendar match for a detected meeting window.
function identify(detected, at = Date.now()) {
  const cands = current(at);
  if (!cands.length) return null;
  const score = (e) =>
    (detected?.title && titleMatchesSubject(detected.title, e.subject) ? 100 : 0) +
    (detected?.label && e.platform === detected.label ? 20 : 0) +
    (e.joinUrl ? 5 : 0) -
    Math.abs(Date.parse(e.start) - at) / 60e3; // closer start time wins
  return cands.sort((a, b) => score(b) - score(a))[0];
}

module.exports = { sync, list, status, current, identify, connectMicrosoft, disconnectMicrosoft, _fromIcsText: (t) => ical.sync.parseICS(t), _parseOutlook: parseOutlook, _outlookScript: OUTLOOK_PS };
