// Code deploy: push a bundle of files into the fixed folder of an Azure Repos repository
// (e.g. PRESALES - DEMO SHELL / DigitalLead) so the Jenkins pipeline can build the image.
// The pipeline always builds the same folder and Dockerfile, so every push replaces the
// folder's contents in one commit, keeping only the files listed under "keep".
import crypto from "node:crypto";
import path from "node:path";
import { storage } from "./storage.js";
import { adoAuth, orgUrl } from "./tickets.js";
import { unzip } from "./zip.js";

const SETTINGS_KEY = "integrations/deploy.json";
const LOG_KEY = "deploy/log.json";
const MAX_FILES = 400;
const MAX_BYTES = 3.5 * 1024 * 1024; // one Azure DevOps push request; Vercel accepts ~4.5 MB bodies

const DEFAULTS = {
  project: "PRESALES - DEMO SHELL",
  repo: "PRESALES - DEMO SHELL",
  branch: "main",
  folder: "DigitalLead",
  keep: ["Dockerfile"],
  pat: "", // optional: a token with Code (Read & write); otherwise the Tickets token is used
  pipelineUrl: "", // Jenkins job page, opened after a push
  jenkinsUser: "",
  jenkinsToken: "",
};

const err = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const mask = (v) => (v ? "••••" + String(v).slice(-4) : "");
const cleanFolder = (f) => String(f || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");

async function rawSettings() {
  const s = { ...DEFAULTS, ...((await storage.getJSON(SETTINGS_KEY)) || {}) };
  const auth = await adoAuth();
  return { ...s, org: auth.org, pat: s.pat || auth.pat, ownPat: Boolean(s.pat) };
}

export async function publicSettings() {
  const s = await rawSettings();
  return {
    org: s.org, project: s.project, repo: s.repo, branch: s.branch, folder: s.folder, keep: s.keep,
    pat: s.ownPat ? mask(s.pat) : "", usesTicketsToken: !s.ownPat, ready: Boolean(s.org && s.pat && s.project && s.repo && s.folder),
    pipelineUrl: s.pipelineUrl, jenkinsUser: s.jenkinsUser, jenkinsToken: mask(s.jenkinsToken),
    repoUrl: s.org && s.project ? `${orgUrl(s.org)}/${encodeURIComponent(s.project)}/_git/${encodeURIComponent(s.repo)}` : "",
  };
}

export async function saveSettings(body = {}) {
  const cur = { ...DEFAULTS, ...((await storage.getJSON(SETTINGS_KEY)) || {}) };
  const next = { ...cur };
  for (const k of ["project", "repo", "branch", "pipelineUrl", "jenkinsUser"]) if (body[k] != null) next[k] = String(body[k]).trim();
  if (body.folder != null) next.folder = cleanFolder(body.folder);
  if (body.keep != null) next.keep = (Array.isArray(body.keep) ? body.keep : String(body.keep).split(/[,\n]/)).map((x) => x.trim()).filter(Boolean).slice(0, 50);
  // Secrets: the UI sends back the masked value when unchanged.
  for (const k of ["pat", "jenkinsToken"]) if (body[k] != null && !String(body[k]).startsWith("••••")) next[k] = String(body[k]).trim();
  if (next.pipelineUrl && !/^https?:\/\//i.test(next.pipelineUrl)) throw err(400, "Pipeline link must start with http:// or https://");
  if (!next.folder) throw err(400, "Folder is required (e.g. DigitalLead)");
  await storage.putJSON(SETTINGS_KEY, next);
  return publicSettings();
}

// ---- Azure Repos REST -----------------------------------------------------------------
function repoBase(s) {
  return `${orgUrl(s.org)}/${encodeURIComponent(s.project)}/_apis/git/repositories/${encodeURIComponent(s.repo)}`;
}
async function ado(s, url, init = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`:${s.pat}`).toString("base64")}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    signal: AbortSignal.timeout(60_000),
  });
  const text = await r.text();
  if (r.status === 203 || /<html/i.test(text.slice(0, 200))) throw err(401, "Azure DevOps rejected the token. It needs the Code (Read & write) scope: create one and paste it under Deploy → Settings.");
  let j = null;
  try { j = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) {
    const m = j?.message || text.slice(0, 300) || r.statusText;
    if (r.status === 401 || r.status === 403 || /TF401027|TF401019|permission/i.test(m)) throw err(403, `Azure DevOps refused: ${m}. The token needs Code (Read & write) on ${s.project}.`);
    throw err(r.status === 404 ? 404 : 502, `Azure DevOps ${r.status}: ${m}`, { adoStatus: r.status });
  }
  return j;
}
function requireReady(s) {
  if (!(s.org && s.pat)) throw err(400, "Connect Azure DevOps first (Tickets settings, or a token under Deploy → Settings)");
  if (!(s.project && s.repo && s.folder)) throw err(400, "Set project, repository and folder under Deploy → Settings");
}

async function branchHead(s) {
  const j = await ado(s, `${repoBase(s)}/refs?filter=${encodeURIComponent(`heads/${s.branch}`)}&api-version=7.1`);
  const ref = (j.value || []).find((x) => x.name === `refs/heads/${s.branch}`);
  if (!ref) throw err(404, `Branch "${s.branch}" was not found in ${s.repo}`);
  return ref.objectId;
}

// Files currently in the deploy folder, paths relative to it.
async function folderFiles(s) {
  const q = new URLSearchParams({
    scopePath: `/${s.folder}`, recursionLevel: "Full",
    "versionDescriptor.version": s.branch, "versionDescriptor.versionType": "branch", "api-version": "7.1",
  });
  try {
    const j = await ado(s, `${repoBase(s)}/items?${q}`);
    const prefix = `/${s.folder}/`;
    return (j.value || []).filter((i) => !i.isFolder && i.gitObjectType !== "tree" && i.path.startsWith(prefix)).map((i) => i.path.slice(prefix.length)).sort();
  } catch (e) {
    if (e.adoStatus === 404) return []; // folder does not exist yet
    throw e;
  }
}

async function lastCommit(s) {
  const q = new URLSearchParams({ "searchCriteria.itemPath": `/${s.folder}`, "searchCriteria.itemVersion.version": s.branch, "searchCriteria.$top": "1", "api-version": "7.1" });
  try {
    const c = (await ado(s, `${repoBase(s)}/commits?${q}`)).value?.[0];
    return c ? { id: c.commitId, short: c.commitId.slice(0, 8), message: c.comment, author: c.author?.name, date: c.author?.date } : null;
  } catch { return null; }
}

export async function status() {
  const s = await rawSettings();
  requireReady(s);
  const [files, commit] = await Promise.all([folderFiles(s), lastCommit(s)]);
  return { target: targetLabel(s), files, commit, keep: s.keep, repoUrl: (await publicSettings()).repoUrl };
}
const targetLabel = (s) => `${s.org} / ${s.project} / ${s.repo} @ ${s.branch} / ${s.folder}/`;

// ---- incoming bundle ------------------------------------------------------------------
// files: [{ path, content (utf-8) } | { path, base64 }] or one { path: "x.zip", base64 } to unpack.
export function normalizeBundle(files) {
  let list = [];
  for (const f of Array.isArray(files) ? files : []) {
    const p = String(f?.path || f?.name || "").replace(/\\/g, "/");
    const data = f.base64 != null ? Buffer.from(String(f.base64), "base64") : Buffer.from(String(f.content ?? ""), "utf8");
    if (/\.zip$/i.test(p) && f.base64 != null) list.push(...unzip(data));
    else list.push({ path: p, data });
  }
  list = list.map((f) => ({ ...f, path: path.posix.normalize(f.path.replace(/^\/+/, "")) }));
  if (list.some((f) => !f.path || f.path === "." || f.path.startsWith("..") || f.path.includes("/../"))) throw err(400, "File paths must stay inside the folder");
  list = list.filter((f) => !/(^|\/)(\.git\/|node_modules\/|__MACOSX\/|\.DS_Store$|Thumbs\.db$)/.test(f.path));
  // Drop one shared top folder (an uploaded "DigitalLead/" or "my-app/" folder or zip root).
  const tops = new Set(list.map((f) => (f.path.includes("/") ? f.path.split("/")[0] : "")));
  if (list.length && tops.size === 1 && !tops.has("")) {
    const top = [...tops][0];
    list = list.map((f) => ({ ...f, path: f.path.slice(top.length + 1) }));
  }
  const seen = new Map();
  for (const f of list) seen.set(f.path, f); // last one wins
  list = [...seen.values()].sort((a, b) => a.path.localeCompare(b.path));
  if (!list.length) throw err(400, "No files to push");
  if (list.length > MAX_FILES) throw err(400, `Too many files (${list.length}, max ${MAX_FILES})`);
  const bytes = list.reduce((n, f) => n + f.data.length, 0);
  if (bytes > MAX_BYTES) throw err(400, `The files total ${(bytes / 1048576).toFixed(1)} MB (max 3.5 MB per push). Leave out large assets or builds.`);
  return list;
}

const keepMatch = (keep, p) => keep.some((k) => k === p || (k.endsWith("/") && p.startsWith(k)));

// What a push will do to the folder.
function planFor(existing, incoming, keep) {
  const inc = new Set(incoming.map((f) => f.path));
  const ex = new Set(existing);
  return {
    add: incoming.filter((f) => !ex.has(f.path)).map((f) => f.path),
    replace: incoming.filter((f) => ex.has(f.path)).map((f) => f.path),
    remove: existing.filter((p) => !inc.has(p) && !keepMatch(keep, p)),
    keep: existing.filter((p) => !inc.has(p) && keepMatch(keep, p)),
  };
}

export async function preview(files) {
  const s = await rawSettings();
  requireReady(s);
  const incoming = normalizeBundle(files, s.folder);
  const existing = await folderFiles(s);
  const plan = planFor(existing, incoming, s.keep);
  return {
    target: targetLabel(s), plan, existingCount: existing.length,
    needsConfirm: plan.replace.length + plan.remove.length > 0,
    files: incoming.map((f) => ({ path: f.path, size: f.data.length })),
    missingDockerfile: !incoming.some((f) => f.path === "Dockerfile") && !existing.includes("Dockerfile"),
  };
}

const isText = (buf) => !buf.subarray(0, 8000).includes(0);

export async function push(user, { files, message, confirm } = {}) {
  const s = await rawSettings();
  requireReady(s);
  const incoming = normalizeBundle(files, s.folder);
  for (let attempt = 0; ; attempt++) {
    const [head, existing] = await Promise.all([branchHead(s), folderFiles(s)]);
    const plan = planFor(existing, incoming, s.keep);
    if (!confirm && plan.replace.length + plan.remove.length > 0) {
      throw err(409, `${s.folder}/ already has code. Confirm to replace it.`, { plan, needsConfirm: true });
    }
    const exists = new Set(existing);
    const changes = [
      ...plan.remove.map((p) => ({ changeType: "delete", item: { path: `/${s.folder}/${p}` } })),
      ...incoming.map((f) => ({
        changeType: exists.has(f.path) ? "edit" : "add",
        item: { path: `/${s.folder}/${f.path}` },
        newContent: isText(f.data) ? { content: f.data.toString("utf8"), contentType: "rawtext" } : { content: f.data.toString("base64"), contentType: "base64encoded" },
      })),
    ];
    const comment = (String(message || "").trim() || `Deploy ${s.folder} from MeetMind`).slice(0, 500) + `\n\nPushed by ${user?.name || user?.username || "MeetMind"} via MeetMind`;
    try {
      const j = await ado(s, `${repoBase(s)}/pushes?api-version=7.1`, {
        method: "POST",
        body: JSON.stringify({ refUpdates: [{ name: `refs/heads/${s.branch}`, oldObjectId: head }], commits: [{ comment, changes }] }),
      });
      const commitId = j.commits?.[0]?.commitId || "";
      const result = {
        ok: true, commitId, short: commitId.slice(0, 8), target: targetLabel(s), plan,
        commitUrl: `${orgUrl(s.org)}/${encodeURIComponent(s.project)}/_git/${encodeURIComponent(s.repo)}/commit/${commitId}`,
        pipelineUrl: s.pipelineUrl, canTrigger: Boolean(s.pipelineUrl && s.jenkinsUser && s.jenkinsToken),
      };
      await logPush(user, result, incoming.length, message);
      return result;
    } catch (e) {
      // Someone else pushed in between: refresh the branch head once and retry.
      if (attempt === 0 && (e.adoStatus === 409 || /TF401028|stale|old object/i.test(e.message))) continue;
      throw e;
    }
  }
}

async function logPush(user, r, count, message) {
  const log = (await storage.getJSON(LOG_KEY)) || [];
  log.unshift({
    id: crypto.randomBytes(4).toString("hex"), at: new Date().toISOString(), by: user?.name || user?.username || "", message: String(message || "").slice(0, 200),
    files: count, removed: r.plan.remove.length, commitId: r.commitId, commitUrl: r.commitUrl, target: r.target,
  });
  await storage.putJSON(LOG_KEY, log.slice(0, 50));
}
export async function history() {
  return (await storage.getJSON(LOG_KEY)) || [];
}

// Optional: start the Jenkins job after a push (needs a Jenkins user + API token, and
// Jenkins must be reachable from where MeetMind runs).
export async function triggerPipeline() {
  const s = await rawSettings();
  if (!(s.pipelineUrl && s.jenkinsUser && s.jenkinsToken)) throw err(400, "Add the Jenkins job link, user and API token under Deploy → Settings");
  const job = s.pipelineUrl.replace(/\/+$/, "").replace(/\/(build|buildWithParameters)$/, "");
  const auth = `Basic ${Buffer.from(`${s.jenkinsUser}:${s.jenkinsToken}`).toString("base64")}`;
  let r;
  try {
    r = await fetch(`${job}/build`, { method: "POST", headers: { Authorization: auth }, signal: AbortSignal.timeout(20_000) });
    if (r.status === 400) r = await fetch(`${job}/buildWithParameters`, { method: "POST", headers: { Authorization: auth }, signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw err(502, `Could not reach Jenkins (${e.cause?.code || e.message}). If Jenkins is on the office network, open the pipeline link and click Build.`);
  }
  if (r.status === 401 || r.status === 403) throw err(502, "Jenkins refused the user / API token");
  if (r.status >= 400) throw err(502, `Jenkins answered ${r.status}`);
  return { ok: true, queued: r.headers.get("location") || "", pipelineUrl: s.pipelineUrl };
}

// AI: write or change the code for a page/journey from a prompt.
export async function generate(prompt, current = []) {
  const { provider, json } = await import("./claude.js");
  if (!(await provider())) throw err(400, "Turn on AI notes first (Team → AI notes)");
  const s = await rawSettings();
  const text = String(prompt || "").trim();
  if (!text) throw err(400, "Describe what to build");
  const ctx = (Array.isArray(current) ? current : []).slice(0, 12).map((f) => `--- ${f.path}\n${String(f.content || "").slice(0, 6000)}`).join("\n");
  const system = `You write small static web front-ends (HTML, CSS, vanilla JavaScript) that are served by nginx from a Docker image.
The files go into the folder "${s.folder}" of a repository; paths are relative to that folder. The Dockerfile${s.keep.length ? ` and ${s.keep.join(", ")}` : ""} already exist and are kept: do not write them unless asked.
The entry page must be index.html. Keep it self-contained (no build step, no npm); CDN links are fine. Make it look professional and responsive.
Return JSON: {"summary": "one sentence", "files": [{"path": "index.html", "content": "..."}]}`;
  const user = `${text}${ctx ? `\n\nCurrent files to change (return the full new content of every file you change):\n${ctx}` : ""}`;
  const out = await json(system, user, { maxTokens: 8000 });
  const files = (Array.isArray(out.files) ? out.files : [])
    .map((f) => ({ path: String(f.path || "").replace(/^\/+/, ""), content: String(f.content ?? "") }))
    .filter((f) => f.path && f.content && !f.path.includes(".."));
  if (!files.length) throw err(502, "The AI did not return any files. Try a more specific prompt.");
  return { summary: String(out.summary || ""), files };
}
