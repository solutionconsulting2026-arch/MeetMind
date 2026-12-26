// Tickets: type an issue once → Azure Boards work item → card in the owning team's Teams channel.
// Routing (which ADO work item type / area path / Teams channel) is per category and set by an admin.
import crypto from "node:crypto";
import { storage } from "./storage.js";

const SETTINGS_KEY = "integrations/tickets.json";
const LOG_KEY = "tickets/tickets.json";
const env = process.env;

const DEFAULT_CATEGORIES = [
  { id: "product-bug", name: "Product bug", workItemType: "Bug", areaPath: "", iterationPath: "", tags: "Product", assignedTo: "", teamsWebhook: "" },
  { id: "cloud-devops", name: "Cloud DevOps", workItemType: "Task", areaPath: "", iterationPath: "", tags: "Cloud;DevOps", assignedTo: "", teamsWebhook: "" },
];
const PRIORITIES = { 1: "Critical", 2: "High", 3: "Medium", 4: "Low" };
const SEVERITY = { 1: "1 - Critical", 2: "2 - High", 3: "3 - Medium", 4: "4 - Low" };

// ---- settings ----------------------------------------------------------------------
async function rawSettings() {
  const s = (await storage.getJSON(SETTINGS_KEY)) || {};
  return {
    org: env.ADO_ORG || s.org || "",
    project: env.ADO_PROJECT || s.project || "",
    pat: env.ADO_PAT || s.pat || "",
    patFromEnv: Boolean(env.ADO_PAT),
    categories: (s.categories?.length ? s.categories : DEFAULT_CATEGORIES).map((c) => ({ ...c })),
  };
}
const mask = (v) => (v ? "••••" + String(v).slice(-4) : "");

// What the UI may see: secrets masked; members don't get them at all.
export async function publicSettings(isAdmin) {
  const s = await rawSettings();
  const adoReady = Boolean(s.org && s.project && s.pat);
  const categories = s.categories.map((c) => ({
    id: c.id, name: c.name, workItemType: c.workItemType, areaPath: c.areaPath, iterationPath: c.iterationPath,
    tags: c.tags, assignedTo: c.assignedTo,
    teamsReady: Boolean(c.teamsWebhook),
    ...(isAdmin ? { teamsWebhook: mask(c.teamsWebhook) } : {}),
  }));
  return { adoReady, org: s.org, project: s.project, ...(isAdmin ? { pat: mask(s.pat), patFromEnv: s.patFromEnv } : {}), categories };
}

const keepIfMasked = (next, prev) => (typeof next === "string" && next.startsWith("••••") ? prev : String(next ?? "").trim());
export async function saveSettings(body = {}) {
  const prev = (await storage.getJSON(SETTINGS_KEY)) || {};
  const prevCats = Object.fromEntries((prev.categories || DEFAULT_CATEGORIES).map((c) => [c.id, c]));
  const cats = (Array.isArray(body.categories) ? body.categories : []).slice(0, 20).map((c, i) => {
    const id = String(c.id || "").replace(/[^\w-]/g, "").slice(0, 40) || `cat-${i + 1}`;
    const old = prevCats[id] || {};
    const url = keepIfMasked(c.teamsWebhook, old.teamsWebhook || "");
    if (url && !/^https:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(url)) throw Object.assign(new Error("Teams webhook must be an https:// URL"), { status: 400 });
    return {
      id,
      name: String(c.name || "Untitled").slice(0, 60),
      workItemType: String(c.workItemType || "Task").slice(0, 60),
      areaPath: String(c.areaPath || "").slice(0, 200),
      iterationPath: String(c.iterationPath || "").slice(0, 200),
      tags: String(c.tags || "").slice(0, 200),
      assignedTo: String(c.assignedTo || "").slice(0, 120),
      teamsWebhook: url,
    };
  });
  const next = {
    org: String(body.org ?? prev.org ?? "").trim().slice(0, 200),
    project: String(body.project ?? prev.project ?? "").trim().slice(0, 200),
    pat: body.pat === undefined ? prev.pat || "" : keepIfMasked(body.pat, prev.pat || ""),
    categories: cats.length ? cats : prev.categories || DEFAULT_CATEGORIES,
  };
  await storage.putJSON(SETTINGS_KEY, next);
  return publicSettings(true);
}

// ---- Azure Boards ----------------------------------------------------------------------
const orgUrl = (org) => (/^https?:\/\//i.test(org) ? org.replace(/\/$/, "") : `https://dev.azure.com/${encodeURIComponent(org)}`);
const html = (t = "") => esc(t).replace(/\n/g, "<br>");
function esc(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export async function createWorkItem(s, cat, t) {
  const type = cat.workItemType || "Task";
  const isBug = /bug/i.test(type);
  const body = [
    `<div>${html(t.description || t.title)}</div>`,
    t.meetingTitle ? `<p><i>From meeting: ${esc(t.meetingTitle)}</i></p>` : "",
    `<p><small>Raised by ${esc(t.creatorName)} via MeetMind</small></p>`,
  ].join("");
  const ops = [
    { op: "add", path: "/fields/System.Title", value: t.title },
    { op: "add", path: isBug ? "/fields/Microsoft.VSTS.TCM.ReproSteps" : "/fields/System.Description", value: body },
    { op: "add", path: "/fields/Microsoft.VSTS.Common.Priority", value: t.priority },
    { op: "add", path: "/fields/System.Tags", value: ["MeetMind", ...String(cat.tags || "").split(/[;,]/)].map((x) => x.trim()).filter(Boolean).join("; ") },
  ];
  if (isBug) ops.push({ op: "add", path: "/fields/Microsoft.VSTS.Common.Severity", value: SEVERITY[t.priority] });
  if (cat.areaPath) ops.push({ op: "add", path: "/fields/System.AreaPath", value: cat.areaPath });
  if (cat.iterationPath) ops.push({ op: "add", path: "/fields/System.IterationPath", value: cat.iterationPath });
  if (cat.assignedTo) ops.push({ op: "add", path: "/fields/System.AssignedTo", value: cat.assignedTo });

  const url = `${orgUrl(s.org)}/${encodeURIComponent(s.project)}/_apis/wit/workitems/$${encodeURIComponent(type)}?api-version=7.1`;
  const send = (list) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json-patch+json", Accept: "application/json", Authorization: `Basic ${Buffer.from(`:${s.pat}`).toString("base64")}` },
      body: JSON.stringify(list),
      signal: AbortSignal.timeout(30_000),
    });
  let r = await send(ops);
  // Process templates differ: if a field (e.g. Severity) doesn't exist on this type, retry without the optional ones.
  if (r.status === 400) {
    const msg = await r.clone().text();
    if (/Severity|Priority|TF51535|cannot find field/i.test(msg))
      r = await send(ops.filter((o) => !/Severity|Priority/.test(o.path)));
  }
  const text = await r.text();
  let j = {};
  try { j = JSON.parse(text); } catch {}
  if (r.status === 203 || /<html/i.test(text.slice(0, 200)))
    throw new Error("Azure DevOps rejected the access token (sign-in page returned). Check the PAT and its Work Items scope.");
  if (!r.ok) throw new Error(`Azure DevOps ${r.status}: ${j.message || text.slice(0, 300)}`);
  return { id: j.id, url: j._links?.html?.href || `${orgUrl(s.org)}/${encodeURIComponent(s.project)}/_workitems/edit/${j.id}` };
}

// ---- Teams (Workflows "Post to a channel when a webhook request is received") -----------
export function teamsCard(t, cat) {
  const facts = [
    { title: "Type", value: cat.name },
    { title: "Priority", value: `P${t.priority} · ${PRIORITIES[t.priority]}` },
    { title: "Raised by", value: t.creatorName },
    ...(t.adoId ? [{ title: "Work item", value: `#${t.adoId}` }] : []),
    ...(t.meetingTitle ? [{ title: "Meeting", value: t.meetingTitle }] : []),
  ];
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        type: "AdaptiveCard",
        version: "1.4",
        body: [
          { type: "TextBlock", text: `${t.priority <= 2 ? "🔴" : "🟡"} New ${cat.name}`, weight: "Bolder", size: "Small", color: t.priority <= 2 ? "Attention" : "Default" },
          { type: "TextBlock", text: t.title, weight: "Bolder", size: "Large", wrap: true },
          ...(t.description ? [{ type: "TextBlock", text: t.description.slice(0, 1500), wrap: true, spacing: "Small" }] : []),
          { type: "FactSet", facts },
        ],
        actions: t.adoUrl ? [{ type: "Action.OpenUrl", title: `Open #${t.adoId} in Azure Boards`, url: t.adoUrl }] : [],
      },
    }],
  };
}
async function postTeams(url, payload) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) });
  if (!r.ok && r.status !== 202) throw new Error(`Teams ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ---- tickets ---------------------------------------------------------------------------
// "!p1", "!high", "!critical" anywhere in the text set priority; first line is the title.
export function parseText(text = "", fallback = 3) {
  let priority = fallback;
  const m = String(text).match(/!(p[1-4]|critical|urgent|high|medium|low)\b/i);
  if (m) priority = { p1: 1, critical: 1, urgent: 1, p2: 2, high: 2, p3: 3, medium: 3, p4: 4, low: 4 }[m[1].toLowerCase()];
  const clean = String(text).replace(/!(p[1-4]|critical|urgent|high|medium|low)\b/gi, "").trim();
  const [first, ...rest] = clean.split(/\r?\n/);
  return { title: first.trim().slice(0, 250), description: rest.join("\n").trim(), priority };
}

async function log() {
  return (await storage.getJSON(LOG_KEY))?.tickets || [];
}
export async function list(limit = 100) {
  return (await log()).slice(0, limit);
}

export async function create(user, input = {}) {
  const s = await rawSettings();
  const cat = s.categories.find((c) => c.id === input.categoryId) ||
    s.categories.find((c) => c.name.toLowerCase() === String(input.category || "").toLowerCase()) ||
    s.categories.find((c) => String(input.category || "").length > 2 && c.name.toLowerCase().includes(String(input.category).toLowerCase()));
  if (!cat) throw Object.assign(new Error(`Unknown ticket type. Use one of: ${s.categories.map((c) => c.name).join(", ")}`), { status: 400 });
  const parsed = input.title ? { title: String(input.title).trim(), description: String(input.description || "").trim(), priority: Number(input.priority) || 3 } : parseText(input.text, Number(input.priority) || 3);
  if (!parsed.title) throw Object.assign(new Error("Describe the issue first"), { status: 400 });
  const priority = Math.min(4, Math.max(1, Math.round(parsed.priority)));
  const adoReady = Boolean(s.org && s.project && s.pat);
  if (!adoReady && !cat.teamsWebhook)
    throw Object.assign(new Error("Tickets aren't set up yet: an admin needs to add Azure DevOps or a Teams channel under Tickets → Settings"), { status: 400 });

  const t = {
    id: `tk_${crypto.randomBytes(6).toString("hex")}`,
    categoryId: cat.id, category: cat.name, workItemType: cat.workItemType,
    title: parsed.title.slice(0, 250), description: parsed.description.slice(0, 8000), priority,
    creatorId: user.id, creatorName: user.name || user.username,
    meetingId: input.meetingId || null, meetingTitle: input.meetingTitle || null,
    createdAt: new Date().toISOString(),
    adoId: null, adoUrl: null, adoError: null, teams: cat.teamsWebhook ? "pending" : "off", teamsError: null,
  };
  if (adoReady) {
    try {
      const w = await createWorkItem(s, cat, t);
      t.adoId = w.id; t.adoUrl = w.url;
    } catch (e) {
      t.adoError = e.message;
    }
  }
  if (cat.teamsWebhook) {
    try {
      await postTeams(cat.teamsWebhook, teamsCard(t, cat));
      t.teams = "sent";
    } catch (e) {
      t.teams = "failed"; t.teamsError = e.message;
    }
  }
  const all = await log();
  await storage.putJSON(LOG_KEY, { tickets: [t, ...all].slice(0, 500) });
  if (adoReady && !t.adoId && t.teams !== "sent") throw Object.assign(new Error(t.adoError || "Ticket could not be created"), { status: 502, ticket: t });
  return t;
}

// Admin "Test" button: checks the token and project without creating anything.
export async function testConnection() {
  const s = await rawSettings();
  if (!(s.org && s.project && s.pat)) throw Object.assign(new Error("Fill in organization, project and token first"), { status: 400 });
  const r = await fetch(`${orgUrl(s.org)}/_apis/projects/${encodeURIComponent(s.project)}?api-version=7.1`, {
    headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`:${s.pat}`).toString("base64")}` },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  if (r.status === 203 || /<html/i.test(text.slice(0, 200))) throw new Error("The access token was rejected");
  if (!r.ok) throw new Error(`Azure DevOps ${r.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  return { ok: true, project: j.name };
}

// Admin "Test" button for a category's Teams channel.
export async function testTeams(categoryId) {
  const s = await rawSettings();
  const cat = s.categories.find((c) => c.id === categoryId);
  if (!cat?.teamsWebhook) throw Object.assign(new Error("No Teams webhook saved for this type"), { status: 400 });
  await postTeams(cat.teamsWebhook, teamsCard({ title: "MeetMind test — this channel will receive new tickets", description: "", priority: 3, creatorName: "MeetMind" }, cat));
  return { ok: true };
}
