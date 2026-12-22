// Tasks & follow-ups: one model, two views.
//   kind "task"      — something to do (from a meeting, or added by hand)
//   kind "followup"  — someone to get back to (person, channel, due date)
// Stored as one JSON document per workspace (tasks/tasks.json); small teams, few writes.
import crypto from "node:crypto";
import { storage } from "./storage.js";

const KEY = "tasks/tasks.json";
const STATUS = ["todo", "doing", "done"];
const PRIORITY = ["high", "medium", "low"];
const err = (status, message) => Object.assign(new Error(message), { status });

let cache = null;
let cacheAt = 0;
async function load(fresh = false) {
  if (!fresh && cache && Date.now() - cacheAt < 2000) return cache;
  cache = (await storage.getJSON(KEY))?.tasks || [];
  cacheAt = Date.now();
  return cache;
}
async function save(tasks) {
  cache = tasks;
  cacheAt = Date.now();
  await storage.putJSON(KEY, { tasks });
}

export const canView = (u, t) => u.role === "admin" || t.creatorId === u.id || t.assigneeId === u.id || t.visibility === "team";
export const canEdit = (u, t) => u.role === "admin" || t.creatorId === u.id || t.assigneeId === u.id;

const str = (v, n) => (v == null ? "" : String(v).trim().slice(0, n));
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");

function clean(input, base = {}) {
  const t = { ...base };
  if ("title" in input) t.title = str(input.title, 300);
  if ("notes" in input) t.notes = str(input.notes, 5000);
  if ("kind" in input) t.kind = input.kind === "followup" ? "followup" : "task";
  if ("status" in input && STATUS.includes(input.status)) t.status = input.status;
  if ("priority" in input && PRIORITY.includes(input.priority)) t.priority = input.priority;
  if ("due" in input) t.due = date(input.due);
  if ("visibility" in input) t.visibility = input.visibility === "team" ? "team" : "private";
  if ("assigneeId" in input) t.assigneeId = str(input.assigneeId, 40);
  if ("assigneeName" in input) t.assigneeName = str(input.assigneeName, 80);
  if ("person" in input) t.person = str(input.person, 120); // follow-up with whom
  if ("channel" in input) t.channel = ["email", "call", "message", "meeting"].includes(input.channel) ? input.channel : "email";
  if ("contact" in input) t.contact = str(input.contact, 200); // email / phone
  if ("tags" in input) t.tags = Array.isArray(input.tags) ? input.tags.slice(0, 10).map((x) => str(x, 30)).filter(Boolean) : [];
  return t;
}

export async function list(user, { scope = "mine", kind } = {}) {
  const all = (await load()).filter((t) => canView(user, t));
  return all
    .filter((t) => (kind ? t.kind === kind : true))
    .filter((t) => (scope === "mine" ? t.assigneeId === user.id || (!t.assigneeId && t.creatorId === user.id) : scope === "created" ? t.creatorId === user.id : true))
    .sort((a, b) => (a.status === "done") - (b.status === "done") || (a.due || "9999").localeCompare(b.due || "9999") || PRIORITY.indexOf(a.priority) - PRIORITY.indexOf(b.priority) || b.createdAt.localeCompare(a.createdAt));
}

export async function create(user, input, extra = {}) {
  const t = clean(input, {
    id: `t_${crypto.randomBytes(6).toString("hex")}`,
    kind: "task",
    status: "todo",
    priority: "medium",
    due: "",
    visibility: "team",
    notes: "",
    tags: [],
    creatorId: user.id,
    creatorName: user.name || user.username,
    assigneeId: user.id,
    assigneeName: user.name || user.username,
    createdAt: new Date().toISOString(),
    ...extra,
  });
  if (!t.title) throw err(400, "A task needs a title");
  if (t.status === "done") t.completedAt = new Date().toISOString();
  const tasks = await load(true);
  tasks.push(t);
  await save(tasks);
  return t;
}

export async function update(user, id, input) {
  const tasks = await load(true);
  const i = tasks.findIndex((t) => t.id === id);
  if (i < 0 || !canView(user, tasks[i])) throw err(404, "Task not found");
  if (!canEdit(user, tasks[i])) throw err(403, "Only the assignee, creator or an admin can change this task");
  const before = tasks[i];
  const t = clean(input, before);
  if (!t.title) throw err(400, "A task needs a title");
  if (t.status === "done" && before.status !== "done") t.completedAt = new Date().toISOString();
  if (t.status !== "done") delete t.completedAt;
  t.updatedAt = new Date().toISOString();
  tasks[i] = t;
  await save(tasks);
  return { task: t, before };
}

export async function remove(user, id) {
  const tasks = await load(true);
  const t = tasks.find((x) => x.id === id);
  if (!t || !canView(user, t)) throw err(404, "Task not found");
  if (!(user.role === "admin" || t.creatorId === user.id)) throw err(403, "Only the creator or an admin can delete this task");
  await save(tasks.filter((x) => x !== t));
  return t;
}

// Link helpers for meeting action items <-> tasks.
export async function byActionItem(meetingId) {
  return (await load(true)).filter((t) => t.meetingId === meetingId && t.actionItemId);
}
export async function setStatusSilently(ids, status) {
  const tasks = await load(true);
  let changed = false;
  for (const t of tasks) {
    if (ids.includes(t.id) && (t.status === "done") !== (status === "done")) {
      t.status = status;
      if (status === "done") t.completedAt = new Date().toISOString();
      else delete t.completedAt;
      changed = true;
    }
  }
  if (changed) await save(tasks);
}
export async function createMany(items) {
  if (!items.length) return [];
  const tasks = await load(true);
  tasks.push(...items);
  await save(tasks);
  return items;
}
