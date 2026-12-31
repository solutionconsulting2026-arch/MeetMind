// Tickets: type an issue once → Azure Boards work item → card in the owning team's Teams channel.
// Routing (which ADO work item type / area path / Teams channel) is per category and set by an admin.
import crypto from "node:crypto";
import { storage } from "./storage.js";

const SETTINGS_KEY = "integrations/tickets.json";
const LOG_KEY = "tickets/tickets.json";
const env = process.env;

// Starting point for the acidaes organization; "Import from work item #" fills the exact values.
const DEFAULT_ORG = "acidaes";
const blank = { areaPath: "", iterationPath: "", tags: "", assignedTo: "", parentId: "", template: "", teamsWebhook: "" };
const DEFAULT_CATEGORIES = [
  { ...blank, id: "product-bug", name: "Product bug", project: "BusinessNext-SAFe-Transformation", workItemType: "Bug", tags: "Presales",
    template: "Steps to reproduce:\n1. \n2. \n\nExpected:\nActual:\nClient / environment:" },
  { ...blank, id: "build-upgrade", name: "Build upgrade", project: "Cloud-DevOps", workItemType: "Task", areaPath: "Cloud-DevOps",
    template: "Hi Amay,\nPlease upgrade the build for NS : " },
  { ...blank, id: "new-deployment", name: "New deployment", project: "Cloud-DevOps", workItemType: "Task", areaPath: "Cloud-DevOps",
    template: "Hi Amay,\nPlease deploy the below services on NS : \n- " },
  { ...blank, id: "devops-request", name: "DevOps request", project: "Cloud-DevOps", workItemType: "Task", areaPath: "Cloud-DevOps",
    template: "Hi team,\nPlease … on NS : " },
];
const PRIORITIES = { 1: "Critical", 2: "High", 3: "Medium", 4: "Low" };
const SEVERITY = { 1: "1 - Critical", 2: "2 - High", 3: "3 - Medium", 4: "4 - Low" };

// ---- settings ----------------------------------------------------------------------
async function rawSettings() {
  const s = (await storage.getJSON(SETTINGS_KEY)) || {};
  return {
    org: env.ADO_ORG || s.org || DEFAULT_ORG,
    project: env.ADO_PROJECT || s.project || "",
    pat: env.ADO_PAT || s.pat || "",
    patFromEnv: Boolean(env.ADO_PAT),
    categories: (s.categories?.length ? s.categories : DEFAULT_CATEGORIES).map((c) => ({ ...c })),
  };
}
// Organization + token, shared with the code deploy feature.
export async function adoAuth() {
  const s = await rawSettings();
  return { org: s.org, pat: s.pat };
}
const projectOf = (s, c) => c.project || s.project;
const isReady = (s) => Boolean(s.org && s.pat && s.categories.some((c) => projectOf(s, c)));
const mask = (v) => (v ? "••••" + String(v).slice(-4) : "");

// What the UI may see: secrets masked; members don't get them at all.
export async function publicSettings(isAdmin) {
  const s = await rawSettings();
  const adoReady = isReady(s);
  const categories = s.categories.map((c) => ({
    id: c.id, name: c.name, project: projectOf(s, c) || "", workItemType: c.workItemType, areaPath: c.areaPath, iterationPath: c.iterationPath,
    tags: c.tags, assignedTo: c.assignedTo, parentId: c.parentId || "", template: c.template || "", fields: c.fields || [],
    teamsReady: Boolean(c.teamsWebhook),
    ...(isAdmin ? { teamsWebhook: mask(c.teamsWebhook) } : {}),
  }));
  return { adoReady, org: s.org, project: s.project, ...(isAdmin ? { pat: mask(s.pat), patFromEnv: s.patFromEnv } : {}), categories };
}

// Extra Azure DevOps fields per type (custom/required ones such as "Build Version"):
// [{ ref, name, required, allowed: [], value (default) }]
function cleanFields(list) {
  return (Array.isArray(list) ? list : []).slice(0, 40).map((f) => ({
    ref: String(f.ref || "").replace(/[^\w.]/g, "").slice(0, 120),
    name: String(f.name || f.ref || "").slice(0, 120),
    required: Boolean(f.required),
    allowed: (Array.isArray(f.allowed) ? f.allowed : []).slice(0, 200).map((v) => String(v).slice(0, 200)),
    value: String(f.value ?? "").slice(0, 1000),
  })).filter((f) => f.ref && !MANAGED.has(f.ref));
}
// Fields MeetMind sets itself or Azure DevOps manages.
const MANAGED = new Set([
  "System.Title", "System.Description", "System.AreaPath", "System.IterationPath", "System.Tags", "System.AssignedTo",
  "System.State", "System.Reason", "System.WorkItemType", "System.TeamProject", "System.Id", "System.Rev", "System.CreatedBy",
  "System.CreatedDate", "System.ChangedBy", "System.ChangedDate", "System.AuthorizedAs", "System.AuthorizedDate", "System.RevisedDate",
  "System.Watermark", "System.History", "System.BoardColumn", "System.BoardColumnDone", "System.BoardLane", "System.CommentCount",
  "System.AreaId", "System.IterationId", "System.NodeName", "System.AreaLevel1", "System.IterationLevel1", "System.Parent",
  "Microsoft.VSTS.Common.Priority", "Microsoft.VSTS.Common.Severity", "Microsoft.VSTS.TCM.ReproSteps",
  "Microsoft.VSTS.Common.StateChangeDate", "Microsoft.VSTS.Common.ActivatedDate", "Microsoft.VSTS.Common.ActivatedBy",
  "Microsoft.VSTS.Common.ClosedDate", "Microsoft.VSTS.Common.ClosedBy", "Microsoft.VSTS.Common.ResolvedDate", "Microsoft.VSTS.Common.ResolvedBy",
]);
const fieldValue = (v) => (v == null ? "" : typeof v === "object" ? v.uniqueName || v.displayName || "" : String(v));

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
      project: String(c.project || "").trim().slice(0, 200),
      parentId: String(c.parentId || "").replace(/\D/g, "").slice(0, 12),
      template: String(c.template || "").slice(0, 2000),
      fields: cleanFields(c.fields),
      teamsWebhook: url,
    };
  });
  const next = {
    org: String(body.org ?? prev.org ?? DEFAULT_ORG).trim().slice(0, 200),
    project: String(body.project ?? prev.project ?? "").trim().slice(0, 200),
    pat: body.pat === undefined ? prev.pat || "" : keepIfMasked(body.pat, prev.pat || ""),
    categories: cats.length ? cats : prev.categories || DEFAULT_CATEGORIES,
  };
  await storage.putJSON(SETTINGS_KEY, next);
  return publicSettings(true);
}

// ---- Azure Boards ----------------------------------------------------------------------
export const orgUrl = (org) => (/^https?:\/\//i.test(org) ? org.replace(/\/$/, "") : `https://dev.azure.com/${encodeURIComponent(org)}`);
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
  for (const f of cat.fields || []) {
    const v = String(t.fields?.[f.ref] ?? f.value ?? "").trim();
    if (v) ops.push({ op: "add", path: `/fields/${f.ref}`, value: v });
  }
  const parent = String(t.parentId || cat.parentId || "").replace(/\D/g, "");
  if (parent)
    ops.push({ op: "add", path: "/relations/-", value: { rel: "System.LinkTypes.Hierarchy-Reverse", url: `${orgUrl(s.org)}/_apis/wit/workItems/${parent}` } });

  const project = projectOf(s, cat);
  if (!project) throw new Error(`No Azure DevOps project set for "${cat.name}"`);
  const url = `${orgUrl(s.org)}/${encodeURIComponent(project)}/_apis/wit/workitems/$${encodeURIComponent(type)}?api-version=7.1`;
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
  if (!r.ok) {
    const m = j.message || text.slice(0, 300);
    const hint = /TF401320|Required|InvalidEmpty/i.test(m)
      ? ` — this work item type needs more fields. Admin: Tickets → Settings → “${cat.name}” → Load required fields (or Import from a work item), then fill them on the form.`
      : "";
    throw new Error(`Azure DevOps ${r.status}: ${m}${hint}`);
  }
  return { id: j.id, url: j._links?.html?.href || `${orgUrl(s.org)}/${encodeURIComponent(project)}/_workitems/edit/${j.id}` };
}

// ---- Teams (Workflows "Post to a channel when a webhook request is received") -----------
export function teamsCard(t, cat) {
  const facts = [
    { title: "Type", value: cat.name },
    { title: "Priority", value: `P${t.priority} · ${PRIORITIES[t.priority]}` },
    { title: "Raised by", value: t.creatorName },
    ...(t.adoId ? [{ title: "Work item", value: `#${t.adoId}` }] : []),
    ...(cat.fields || []).filter((f) => t.fields?.[f.ref]).slice(0, 8).map((f) => ({ title: f.name, value: t.fields[f.ref] })),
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
  const adoReady = Boolean(s.org && s.pat && projectOf(s, cat));
  const missing = (cat.fields || []).filter((f) => f.required && !String(input.fields?.[f.ref] ?? input.fields?.[f.name] ?? f.value ?? "").trim());
  if (adoReady && missing.length) throw Object.assign(new Error(`Please fill in: ${missing.map((f) => f.name).join(", ")}`), { status: 400 });
  if (!adoReady && !cat.teamsWebhook)
    throw Object.assign(new Error("Tickets aren't set up yet: an admin needs to add Azure DevOps or a Teams channel under Tickets → Settings"), { status: 400 });

  const t = {
    id: `tk_${crypto.randomBytes(6).toString("hex")}`,
    categoryId: cat.id, category: cat.name, workItemType: cat.workItemType,
    title: parsed.title.slice(0, 250), description: parsed.description.slice(0, 8000), priority,
    creatorId: user.id, creatorName: user.name || user.username,
    meetingId: input.meetingId || null, meetingTitle: input.meetingTitle || null,
    parentId: String(input.parentId || cat.parentId || "").replace(/\D/g, "") || null,
    fields: Object.fromEntries((cat.fields || []).map((f) => [f.ref, String(input.fields?.[f.ref] ?? input.fields?.[f.name] ?? f.value ?? "").trim().slice(0, 1000)]).filter(([, v]) => v)),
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

const authHeader = (s) => ({ Accept: "application/json", Authorization: `Basic ${Buffer.from(`:${s.pat}`).toString("base64")}` });
async function adoGet(s, path) {
  const r = await fetch(`${orgUrl(s.org)}${path}`, { headers: authHeader(s), signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  if (r.status === 203 || /<html/i.test(text.slice(0, 200))) throw new Error("The access token was rejected (check the PAT and its Work Items scope)");
  if (!r.ok) {
    let m = text.slice(0, 200);
    try { m = JSON.parse(text).message || m; } catch {}
    throw new Error(`Azure DevOps ${r.status}: ${m}`);
  }
  return JSON.parse(text);
}

// Admin "Test" button: checks the token against every project the ticket types use.
export async function testConnection() {
  const s = await rawSettings();
  if (!(s.org && s.pat)) throw Object.assign(new Error("Fill in organization and token first"), { status: 400 });
  const projects = [...new Set(s.categories.map((c) => projectOf(s, c)).filter(Boolean))];
  if (!projects.length) throw Object.assign(new Error("Set a project on at least one ticket type"), { status: 400 });
  const out = [];
  for (const p of projects) out.push((await adoGet(s, `/_apis/projects/${encodeURIComponent(p)}?api-version=7.1`)).name);
  return { ok: true, projects: out, project: out.join(", ") };
}

// "Import from work item #": copy routing from an existing item (type, area, iteration, assignee, tags, parent).
export async function importFromWorkItem(id) {
  const s = await rawSettings();
  if (!(s.org && s.pat)) throw Object.assign(new Error("Save the organization and token first"), { status: 400 });
  const wid = String(id).replace(/\D/g, "");
  if (!wid) throw Object.assign(new Error("Enter a work item number"), { status: 400 });
  const w = await adoGet(s, `/_apis/wit/workitems/${wid}?$expand=relations&api-version=7.1`);
  const f = w.fields || {};
  const parentRel = (w.relations || []).find((r) => r.rel === "System.LinkTypes.Hierarchy-Reverse");
  const who = f["System.AssignedTo"];
  // Required fields of this type, plus any custom fields the reference item uses, prefilled from it.
  let defs = [];
  try { defs = await typeFields(f["System.TeamProject"], f["System.WorkItemType"]); } catch {}
  const fields = defs.map((d) => ({ ...d, value: fieldValue(f[d.ref]) || d.value }));
  for (const [ref, v] of Object.entries(f))
    if (/^Custom\./.test(ref) && !fields.some((x) => x.ref === ref) && fieldValue(v))
      fields.push({ ref, name: ref.replace(/^Custom\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "), required: false, allowed: [], value: fieldValue(v) });
  return {
    id: w.id,
    title: f["System.Title"] || "",
    project: f["System.TeamProject"] || "",
    workItemType: f["System.WorkItemType"] || "",
    areaPath: f["System.AreaPath"] || "",
    iterationPath: f["System.IterationPath"] || "",
    assignedTo: (typeof who === "object" ? who?.uniqueName : who) || "",
    assignedToName: (typeof who === "object" ? who?.displayName : "") || "",
    tags: f["System.Tags"] || "",
    parentId: parentRel ? String(parentRel.url.split("/").pop()) : "",
    fields: cleanFields(fields),
    description: String(f["System.Description"] || f["Microsoft.VSTS.TCM.ReproSteps"] || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim().slice(0, 1000),
  };
}

// Required (and picklist) fields of a work item type, minus the ones MeetMind fills itself.
export async function typeFields(project, type) {
  const s = await rawSettings();
  if (!(s.org && s.pat && project && type)) throw Object.assign(new Error("Set the project and work item type first"), { status: 400 });
  const j = await adoGet(s, `/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(type)}/fields?$expand=allowedValues&api-version=7.1`);
  return (j.value || [])
    .filter((f) => f.alwaysRequired && !MANAGED.has(f.referenceName))
    .map((f) => ({ ref: f.referenceName, name: f.name, required: true, allowed: (f.allowedValues || []).map(String), value: fieldValue(f.defaultValue) }));
}

// Work item types a project offers (for the type picker).
export async function workItemTypes(project) {
  const s = await rawSettings();
  if (!(s.org && s.pat && project)) return [];
  const j = await adoGet(s, `/${encodeURIComponent(project)}/_apis/wit/workitemtypes?api-version=7.1`);
  return (j.value || []).filter((t) => !t.isDisabled).map((t) => t.name).sort();
}

// Admin "Test" button for a category's Teams channel.
export async function testTeams(categoryId) {
  const s = await rawSettings();
  const cat = s.categories.find((c) => c.id === categoryId);
  if (!cat?.teamsWebhook) throw Object.assign(new Error("No Teams webhook saved for this type"), { status: 400 });
  await postTeams(cat.teamsWebhook, teamsCard({ title: "MeetMind test — this channel will receive new tickets", description: "", priority: 3, creatorName: "MeetMind" }, cat));
  return { ok: true };
}

// ---- Prompt-based drafting ---------------------------------------------------
// "Upgrade presales-meadg to 27R3, urgent" -> { categoryId, title, description, priority, fields, parentId, missing }
const PRI = { p1: 1, critical: 1, urgent: 1, blocker: 1, asap: 1, p2: 2, high: 2, p3: 3, medium: 3, normal: 3, p4: 4, low: 4 };
function guessPriority(text) {
  const m = String(text).toLowerCase().match(/\b(p[1-4]|critical|urgent|blocker|asap|high|medium|normal|low)\b/);
  return m ? PRI[m[1]] : 3;
}
function matchAllowed(v, allowed) {
  if (!allowed?.length) return String(v ?? "").trim();
  const x = String(v ?? "").trim().toLowerCase();
  return allowed.find((a) => a.toLowerCase() === x) || allowed.find((a) => x && (a.toLowerCase().includes(x) || x.includes(a.toLowerCase()))) || "";
}
function finish(cat, d, text) {
  const fields = {};
  for (const f of cat.fields || []) {
    const v = matchAllowed(d.fields?.[f.ref] ?? d.fields?.[f.name], f.allowed) || f.value || "";
    if (v) fields[f.ref] = v;
  }
  const missing = (cat.fields || []).filter((f) => f.required && !fields[f.ref]).map((f) => f.name);
  const pr = Math.min(4, Math.max(1, Math.round(Number(d.priority) || guessPriority(text))));
  return {
    categoryId: cat.id, category: cat.name,
    title: String(d.title || text.split("\n")[0]).trim().slice(0, 250),
    description: String(d.description || "").trim().slice(0, 8000),
    priority: pr, parentId: String(d.parentId || "").replace(/\D/g, ""), fields, missing,
  };
}
function heuristic(cats, text) {
  const t = text.toLowerCase();
  const score = (c) => {
    const words = `${c.name} ${c.workItemType} ${c.id}`.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
    let n = words.filter((w) => t.includes(w)).length;
    if (/bug|error|fail|broken|issue|not work|crash/.test(t) && /bug/i.test(c.workItemType + c.name)) n += 3;
    if (/upgrade/.test(t) && /upgrade/i.test(c.name)) n += 3;
    if (/deploy/.test(t) && /deploy/i.test(c.name)) n += 2;
    return n;
  };
  const cat = [...cats].sort((a, b) => score(b) - score(a))[0];
  const ns = text.match(/presales-[\w-]+|\bns\s*[:=]?\s*([\w-]+)/i);
  const nsVal = ns ? (ns[1] || ns[0]) : "";
  const ver = text.match(/\b\d{2}R\d\b/i)?.[0] || "";
  const fields = {};
  for (const f of cat.fields || []) {
    if (/namespace|\bns\b/i.test(f.name) && nsVal) fields[f.ref] = nsVal;
    if (/version|build/i.test(f.name) && ver) fields[f.ref] = ver.toUpperCase();
  }
  let description = cat.template || "";
  if (nsVal && /NS\s*:\s*$/m.test(description)) description = description.replace(/(NS\s*:\s*)$/m, `$1${nsVal}`);
  description = description ? `${description}\n\n${text}` : text;
  return finish(cat, { title: text.split("\n")[0], description, fields, parentId: text.match(/(?:parent|epic)\s*#?\s*(\d{4,})/i)?.[1] || "" }, text);
}

export async function draft(text) {
  text = String(text || "").trim().slice(0, 4000);
  if (!text) throw Object.assign(new Error("Describe the ticket first"), { status: 400 });
  const s = await rawSettings();
  if (!s.categories.length) throw Object.assign(new Error("No ticket types configured"), { status: 400 });
  const { provider, json } = await import("./claude.js");
  if (!(await provider())) return { ...heuristic(s.categories, text), ai: false };
  const types = s.categories.map((c) => ({
    id: c.id, name: c.name, project: projectOf(s, c), workItemType: c.workItemType, defaultParent: c.parentId || "",
    template: c.template || "",
    fields: (c.fields || []).map((f) => ({ ref: f.ref, name: f.name, required: f.required, allowed: f.allowed.slice(0, 40), default: f.value || "" })),
  }));
  const system = `You turn a short request into an Azure Boards ticket for an enterprise software team.
Pick the best ticket type. Write a crisp title (max 12 words, no priority words). Write the description in the type's template style
(fill the template's blanks, e.g. "NS : presales-xyz"), then add any extra detail from the request. Never invent facts that are not in the request.
Fill field values only from the request or the field's default; for fields with "allowed" values use one of them exactly; leave unknown fields "".
Priority 1 = critical/urgent/blocker, 2 = high, 3 = normal (default), 4 = low.
Return JSON: {"categoryId": string, "title": string, "description": string, "priority": 1-4, "parentId": string digits or "", "fields": {fieldRef: value}}`;
  let d = {};
  try { d = await json(system, `Ticket types:\n${JSON.stringify(types)}\n\nRequest:\n${text}`); }
  catch (e) { return { ...heuristic(s.categories, text), ai: false, aiError: e.message }; }
  const cat = s.categories.find((c) => c.id === d.categoryId) || s.categories.find((c) => c.name.toLowerCase() === String(d.categoryId || "").toLowerCase()) || s.categories.find((c) => c.id === heuristic(s.categories, text).categoryId);
  return { ...finish(cat, d, text), ai: true };
}
