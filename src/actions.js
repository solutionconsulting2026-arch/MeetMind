// Action items: one editable list per meeting (m.actionItems).
// Sources: "claude" (from Claude's notes), "auto" (rule-based, no API key needed), "manual".
import crypto from "node:crypto";
import { speakerName } from "./meetings.js";

const VERBS =
  "send|share|follow up|schedule|set up|setup|prepare|draft|review|check|update|create|book|call|email|mail|write|look into|get back|circulate|finali[sz]e|fix|deploy|reach out|confirm|organi[sz]e|arrange|submit|complete|finish|provide|test|investigate|sort out|coordinate|connect|loop in|ping|raise|align|present|build|plan|document|upload|invite|cancel|approve|sign";
const FIRST = new RegExp(`\\b(i need to|i have to|i must|i should|i'?ll|i will|i'm going to|i am going to|i can|let me|i'?ll take|i'?ll make sure)\\b[^.?!]*\\b(${VERBS})\\b`, "i");
const TEAM = new RegExp(`\\b(we'?ll|we will|we need to|we should|we have to|we must)\\b[^.?!]*\\b(${VERBS})\\b`, "i");
const ASK = new RegExp(`\\b(can you|could you|would you|please|you'?ll need to|you need to|make sure you)\\b[^.?!]*\\b(${VERBS})\\b`, "i");
const MARKER = /\b(action item|next steps?|to-?do|takeaway)\b/i;
const DUE =
  /\b(today|tonight|tomorrow|this week|next week|end of (?:the )?(?:day|week|month|quarter)|eod|eow|by (?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:on |this |next )?(?:mon|tues|wednes|thurs|fri)day|by (?:the )?\d{1,2}(?:st|nd|rd|th)?(?: of)?(?: \w+)?)\b/i;

export const newId = () => `a_${crypto.randomBytes(5).toString("hex")}`;

export function extract(m) {
  const items = [];
  const seen = new Set();
  const segs = m.transcript?.segments || [];
  for (const [i, seg] of segs.entries()) {
    const who = speakerName(m, seg.speaker);
    // "Can you…?" answered "Sure" by the next speaker -> they own it.
    const next = segs[i + 1];
    const taker = next && next.speaker && next.speaker !== seg.speaker && /^(sure|yes|yeah|yep|will do|ok(ay)?|got it|on it|absolutely|no problem|of course|definitely|i can)\b/i.test(next.text.trim())
      ? speakerName(m, next.speaker) : "";
    for (const raw of seg.text.split(/(?<=[.?!])\s+/)) {
      const s = raw.trim();
      if (s.length < 15 || s.length > 300 || /\?$/.test(s) && !ASK.test(s)) continue;
      let owner = null;
      if (FIRST.test(s)) owner = who || "";
      else if (ASK.test(s)) owner = taker;
      else if (TEAM.test(s)) owner = "Team";
      else if (MARKER.test(s)) owner = who || "";
      if (owner === null) continue;
      const key = s.toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ id: newId(), text: s.replace(/^(so|and|okay|ok|yeah|right|um|uh),?\s+/i, ""), owner, due: s.match(DUE)?.[0] || "", done: false, source: "auto", at: seg.start });
      if (items.length >= 25) return items;
    }
  }
  return items;
}

export function fromClaude(summary) {
  return (summary?.action_items || []).map((a) => ({ id: newId(), text: a.task, owner: a.owner || "", due: a.due || "", done: false, source: "claude" }));
}

// Replace generated items, keep manual ones and the done state of items that survive.
export function merge(existing, generated = []) {
  existing ||= [];
  const done = new Set(existing.filter((a) => a.done).map((a) => a.text));
  const linked = new Map(existing.filter((a) => a.taskId).map((a) => [a.text, a.taskId]));
  return [
    ...existing.filter((a) => a.source === "manual"),
    ...generated.map((a) => ({ ...a, done: done.has(a.text), ...(linked.has(a.text) ? { taskId: linked.get(a.text) } : {}) })),
  ];
}

export function sanitize(list) {
  if (!Array.isArray(list)) return null;
  return list.slice(0, 200).map((a) => ({
    id: typeof a.id === "string" && /^[\w-]{1,40}$/.test(a.id) ? a.id : newId(),
    text: String(a.text || "").trim().slice(0, 500),
    owner: String(a.owner || "").trim().slice(0, 80),
    due: String(a.due || "").trim().slice(0, 40),
    done: Boolean(a.done),
    source: ["auto", "claude", "manual"].includes(a.source) ? a.source : "manual",
    ...(Number.isFinite(a.at) ? { at: a.at } : {}),
  })).filter((a) => a.text);
}

// Stored list, or (for meetings made before action items existed) Claude's, with stable ids.
export const items = (m) => m.actionItems || fromClaude(m.summary).map((a, i) => ({ ...a, id: `c${i}` }));
