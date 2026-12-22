// Team-wide helpers: member directory, synced calendars, home dashboard, meeting -> task automation.
import crypto from "node:crypto";
import { storage } from "./storage.js";
import * as auth from "./auth.js";
import * as tasks from "./tasks.js";
import * as meetings from "./meetings.js";
import { items as actionItems } from "./actions.js";

export async function members() {
  const users = (await auth.loadUsers()).filter((u) => !u.disabled);
  return [auth.ADMIN, ...users].map((u) => ({ id: u.id, name: u.name || u.username, username: u.username, role: u.role }));
}

// Calendar events pushed by the desktop app (next ~7 days) per user.
const calKey = (uid) => `calendars/${uid.replace(/[^\w-]/g, "")}.json`;
export async function saveCalendar(user, events) {
  const clean = (Array.isArray(events) ? events : []).slice(0, 300).map((e) => ({
    id: String(e.id || "").slice(0, 200),
    subject: String(e.subject || "").slice(0, 200),
    start: String(e.start || "").slice(0, 40),
    end: String(e.end || "").slice(0, 40),
    organizer: String(e.organizer || "").slice(0, 120),
    attendees: Array.isArray(e.attendees) ? e.attendees.slice(0, 100).map((a) => String(a).slice(0, 120)) : [],
    joinUrl: /^https:\/\//.test(e.joinUrl || "") ? String(e.joinUrl).slice(0, 1000) : "",
    platform: String(e.platform || "").slice(0, 30),
  })).filter((e) => e.subject && !Number.isNaN(Date.parse(e.start)));
  await storage.putJSON(calKey(user.id), { syncedAt: new Date().toISOString(), events: clean });
  return clean.length;
}
export async function calendar(user) {
  return (await storage.getJSON(calKey(user.id))) || { syncedAt: null, events: [] };
}

// Find the team member an action-item owner refers to ("Rahul", "rahul.m", "Rahul Mehta").
export function matchMember(list, owner) {
  const o = String(owner || "").trim().toLowerCase();
  if (!o || o === "team") return null;
  return (
    list.find((u) => u.name.toLowerCase() === o || u.username === o) ||
    list.find((u) => u.name.toLowerCase().split(/\s+/)[0] === o.split(/\s+/)[0] && o.split(/\s+/)[0].length > 2) ||
    null
  );
}
const isFollowup = (text) => /\b(follow[- ]?up|get back to|reach out|circle back|send .* to|email|call|ping|check in with)\b/i.test(text);

// After a meeting is processed: every action item whose owner is a teammate becomes their task.
export async function tasksFromMeeting(m) {
  const list = await members();
  const linked = await tasks.byActionItem(m.id);
  const existing = new Set([...linked.map((t) => t.actionItemId), ...linked.map((t) => t.title)]);
  const now = new Date().toISOString();
  const owner = list.find((u) => u.id === m.ownerId) || { id: m.ownerId, name: m.ownerName };
  const out = [];
  for (const a of m.actionItems || []) {
    if (a.taskId || existing.has(a.id) || existing.has(a.text) || a.done) continue;
    const who = matchMember(list, a.owner);
    if (!who) continue;
    out.push({
      id: `t_${crypto.randomBytes(6).toString("hex")}`,
      kind: isFollowup(a.text) ? "followup" : "task",
      title: a.text,
      notes: "",
      status: "todo",
      priority: "medium",
      due: dueFrom(a.due, m.createdAt),
      visibility: m.shared ? "team" : "private",
      tags: ["meeting"],
      creatorId: owner.id,
      creatorName: owner.name,
      assigneeId: who.id,
      assigneeName: who.name,
      meetingId: m.id,
      meetingTitle: m.title,
      actionItemId: a.id,
      createdAt: now,
    });
    a.taskId = out.at(-1).id;
  }
  await tasks.createMany(out);
  return out;
}

// "by Friday", "tomorrow", "next week" -> YYYY-MM-DD relative to the meeting date.
export function dueFrom(text, fromIso) {
  const t = String(text || "").toLowerCase();
  if (!t) return "";
  const d = new Date(fromIso || Date.now());
  const iso = (x) => x.toISOString().slice(0, 10);
  if (/today|tonight|eod|end of (the )?day/.test(t)) return iso(d);
  if (/tomorrow/.test(t)) return iso(new Date(d.getTime() + 864e5));
  if (/next week/.test(t)) return iso(new Date(d.getTime() + 7 * 864e5));
  if (/this week|eow|end of (the )?week/.test(t)) { const x = new Date(d); x.setDate(x.getDate() + ((5 - x.getDay() + 7) % 7)); return iso(x); }
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const i = days.findIndex((n) => t.includes(n));
  if (i >= 0) { const x = new Date(d); x.setDate(x.getDate() + (((i - x.getDay() + 7) % 7) || 7)); return iso(x); }
  return "";
}

// When action items change on a meeting, mirror done-state to linked tasks.
export async function syncActionItemsToTasks(m) {
  const linked = await tasks.byActionItem(m.id);
  const byItem = new Map((m.actionItems || []).map((a) => [a.id, a]));
  const done = linked.filter((t) => byItem.get(t.actionItemId)?.done && t.status !== "done").map((t) => t.id);
  const undone = linked.filter((t) => byItem.has(t.actionItemId) && !byItem.get(t.actionItemId).done && t.status === "done").map((t) => t.id);
  if (done.length) await tasks.setStatusSilently(done, "done");
  if (undone.length) await tasks.setStatusSilently(undone, "todo");
}
// When a linked task is completed/reopened, mirror it onto the meeting's action item.
export async function syncTaskToMeeting(t) {
  if (!t.meetingId || !t.actionItemId) return;
  const m = await meetings.get(t.meetingId);
  const a = m?.actionItems?.find((x) => x.id === t.actionItemId);
  if (!a || a.done === (t.status === "done")) return;
  a.done = t.status === "done";
  await meetings.save(m);
}

// Everything the Home screen needs in one round trip.
export async function home(user, clientToday) {
  // The browser sends its own local date so "today" matches the user's time zone.
  const today = /^\d{4}-\d{2}-\d{2}$/.test(clientToday || "") ? clientToday : new Date().toISOString().slice(0, 10);
  const mine = await tasks.list(user, { scope: "mine" });
  const open = mine.filter((t) => t.status !== "done");
  const visibleMeetings = (await meetings.list()).filter((m) => auth.canView(user, m));
  const weekAgo = Date.now() - 7 * 864e5;
  const recent = visibleMeetings.slice(0, 6).map((m) => {
    const { transcript, ...light } = meetings.view(m);
    return light;
  });
  const openActions = visibleMeetings.flatMap((m) => actionItems(m).filter((a) => !a.done).map((a) => ({ ...a, meetingId: m.id, meetingTitle: m.title })));
  const cal = await calendar(user);
  const doneThisWeek = mine.filter((t) => t.completedAt && Date.parse(t.completedAt) > weekAgo).length;
  return {
    today,
    tasks: open.filter((t) => t.kind === "task"),
    followups: open.filter((t) => t.kind === "followup"),
    calendar: cal,
    recent,
    unassignedActions: openActions.filter((a) => !a.taskId).slice(0, 8),
    stats: {
      dueToday: open.filter((t) => t.due === today).length,
      overdue: open.filter((t) => t.due && t.due < today).length,
      open: open.length,
      followupsDue: open.filter((t) => t.kind === "followup" && t.due && t.due <= today).length,
      doneThisWeek,
      meetingsThisWeek: visibleMeetings.filter((m) => Date.parse(m.createdAt) > weekAgo).length,
      hoursThisWeek: Math.round(visibleMeetings.filter((m) => Date.parse(m.createdAt) > weekAgo).reduce((n, m) => n + (m.durationSec || 0), 0) / 360) / 10,
    },
  };
}
