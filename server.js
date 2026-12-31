import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { waitUntil } from "@vercel/functions";
import { config, isServerless } from "./src/config.js";
import * as meetings from "./src/meetings.js";
import * as tickets from "./src/tickets.js";
import * as deploy from "./src/deploy.js";
import * as tasks from "./src/tasks.js";
import * as workspace from "./src/workspace.js";
import * as actions from "./src/actions.js";
import { processMeeting } from "./src/pipeline.js";
import { parseTranscript } from "./src/transcribe.js";
import { ask, provider } from "./src/claude.js";
import * as groq from "./src/groq.js";
import { handleMcp } from "./src/mcp.js";
import * as auth from "./src/auth.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable("x-powered-by");

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get("/healthz", (_req, res) => res.json({ ok: true }));

// ---- MCP connector for Claude (per-user tokens) --------------------------
const mcpAuth = wrap(async (req, res, next) => {
  const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  req.user = await auth.userFromConnectorToken(req.params.token || bearer || req.query.token);
  if (req.user) return next();
  res.status(401).json({ error: "invalid MCP token" });
});
const mcpRoute = [express.json({ limit: "4mb" }), mcpAuth, wrap(handleMcp)];
const mcpNoGet = (_req, res) => res.status(405).set("Allow", "POST").end();
app.post("/mcp", ...mcpRoute);
app.post("/mcp/:token", ...mcpRoute);
app.all(["/mcp", "/mcp/:token"], mcpNoGet);

// The web app shell is public (it holds no data); every API call needs a session.
app.use(express.static(path.join(here, "public")));

// ---- API ------------------------------------------------------------------
const api = express.Router();
api.use(express.json({ limit: "10mb" }));

// ---- Sign-in ---------------------------------------------------------------
api.post(
  "/auth/login",
  wrap(async (req, res) => {
    const user = await auth.login(req.body?.username, req.body?.password);
    if (!user) return res.status(401).json({ error: "Wrong username or password" });
    auth.setSession(res, user);
    res.json({ user: auth.publicUser(user) });
  }),
);
api.post("/auth/logout", (_req, res) => {
  auth.clearSession(res);
  res.status(204).end();
});

api.use(auth.requireUser);

api.get("/me", (req, res) => res.json({ user: auth.publicUser(req.user), authEnabled: auth.authEnabled }));
api.post(
  "/me/password",
  wrap(async (req, res) => {
    const u = await auth.changeOwnPassword(req.user, req.body?.current, req.body?.next);
    auth.setSession(res, u);
    res.json({ user: auth.publicUser(u) });
  }),
);
api.post(
  "/me/connector",
  wrap(async (req, res) => {
    const token = await auth.rotateConnector(req.user);
    res.json({ url: `${config.publicUrl}/mcp/${token}` });
  }),
);

// ---- Team admin ------------------------------------------------------------
const admin = express.Router();
admin.use(auth.requireAdmin);
admin.get("/ai", wrap(async (_req, res) => res.json({ ...(await groq.publicSettings()), claude: config.claude.enabled })));
admin.put("/ai", wrap(async (req, res) => res.json(await groq.saveSettings(req.body || {}))));
admin.post("/ai/test", wrap(async (_req, res) => res.json(await groq.test())));
admin.get("/users", wrap(async (_req, res) => res.json((await auth.loadUsers()).map(auth.publicUser))));
admin.post("/users", wrap(async (req, res) => res.status(201).json(await auth.createUser(req.body || {}))));
admin.patch("/users/:id", wrap(async (req, res) => res.json(await auth.updateUser(req.params.id, req.body || {}, req.user))));
admin.delete(
  "/users/:id",
  wrap(async (req, res) => {
    await auth.deleteUser(req.params.id, req.user);
    res.status(204).end();
  }),
);
admin.put("/tickets/settings", wrap(async (req, res) => res.json(await tickets.saveSettings(req.body || {}))));
admin.post("/tickets/import/:wid", wrap(async (req, res) => res.json(await tickets.importFromWorkItem(req.params.wid))));
admin.get("/tickets/fields", wrap(async (req, res) => res.json(await tickets.typeFields(String(req.query.project || ""), String(req.query.type || "")))));
admin.get("/tickets/types", wrap(async (req, res) => res.json(await tickets.workItemTypes(String(req.query.project || "")))));
admin.post("/tickets/test", wrap(async (_req, res) => res.json(await tickets.testConnection())));
// ---- Code deploy (Azure Repos folder for the Jenkins image build) ----
admin.get("/deploy/settings", wrap(async (_req, res) => res.json(await deploy.publicSettings())));
admin.put("/deploy/settings", wrap(async (req, res) => res.json(await deploy.saveSettings(req.body || {}))));
admin.get("/deploy/status", wrap(async (_req, res) => res.json(await deploy.status())));
admin.get("/deploy/history", wrap(async (_req, res) => res.json(await deploy.history())));
admin.post("/deploy/preview", wrap(async (req, res) => res.json(await deploy.preview(req.body?.files))));
admin.post("/deploy/generate", wrap(async (req, res) => res.json(await deploy.generate(req.body?.prompt, req.body?.current))));
admin.post("/deploy/trigger", wrap(async (_req, res) => res.json(await deploy.triggerPipeline())));
admin.post(
  "/deploy/push",
  wrap(async (req, res) => {
    try {
      res.json(await deploy.push(req.user, req.body || {}));
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message, plan: e.plan, needsConfirm: e.needsConfirm });
    }
  }),
);
admin.post("/tickets/test-teams/:id", wrap(async (req, res) => res.json(await tickets.testTeams(req.params.id))));
api.use("/admin", admin);

// ---- Meetings --------------------------------------------------------------
const loader = (check) =>
  wrap(async (req, res, next) => {
    req.meeting = await meetings.get(req.params.id);
    if (!req.meeting || !auth.canView(req.user, req.meeting)) return res.status(404).json({ error: "meeting not found" });
    if (check === "edit" && !auth.canEdit(req.user, req.meeting))
      return res.status(403).json({ error: "Only the owner or an admin can change this meeting" });
    next();
  });
const load = loader("view");
const loadEdit = loader("edit");

api.get("/config", wrap(async (_req, res) => {
  const ai = await provider();
  res.json({
    transcription: config.transcription.provider,
    transcriptionReady:
      (config.transcription.provider === "deepgram" && Boolean(config.transcription.deepgramKey)) ||
      (config.transcription.provider === "whisper-local" && Boolean(config.transcription.whisperModel)),
    claude: Boolean(ai),
    model: ai ? (ai.name === "groq" ? `Groq · ${ai.model}` : ai.model) : "",
    aiProvider: ai?.name || "",
    storage: config.storage.driver,
    webhooks: config.webhooks.length,
    mcpUrl: `${config.publicUrl}/mcp/<your-token>`,
  });
}));

api.get(
  "/meetings",
  wrap(async (req, res) => {
    const all = (await meetings.list()).filter((m) => auth.canView(req.user, m));
    // Serverless has no startup hook: sweep for interrupted recordings here.
    if (isServerless && all.some((m) => m.status === "recording"))
      waitUntil(meetings.recoverInterrupted((id) => processMeeting(id)).catch((e) => console.error("[recover]", e)));
    res.json(all.map((m) => meetings.view(m)));
  }),
);

api.post(
  "/meetings",
  wrap(async (req, res) => {
    const source = ["recording", "desktop"].includes(req.body?.source) ? req.body.source : "recording";
    const m = await meetings.create({ title: req.body?.title, hasVideo: Boolean(req.body?.hasVideo), owner: req.user, source, calendar: req.body?.calendar });
    res.status(201).json(meetings.view(m));
  }),
);

api.put(
  "/meetings/:id/chunks/:kind/:seq",
  express.raw({ type: () => true, limit: "100mb" }),
  loadEdit,
  wrap(async (req, res) => {
    const { kind } = req.params;
    if (!meetings.MEDIA[kind]) return res.status(400).json({ error: "kind must be audio or video" });
    try {
      res.json(await meetings.appendChunk(req.meeting, kind, Number(req.params.seq), req.body));
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  }),
);

api.post(
  "/meetings/:id/finish",
  loadEdit,
  wrap(async (req, res) => {
    if (req.meeting.status !== "recording") return res.json(meetings.view(req.meeting));
    const m = await meetings.commit(req.params.id, { durationSec: Number(req.body?.durationSec) || 0 });
    m.status = "transcribing";
    await meetings.save(m);
    processMeeting(m.id);
    res.json(meetings.view(m));
  }),
);

// Open action items across every meeting the user can see.
api.get(
  "/action-items",
  wrap(async (req, res) => {
    const out = [];
    for (const m of await meetings.list()) {
      if (!auth.canView(req.user, m)) continue;
      for (const a of actions.items(m))
        out.push({ ...a, meetingId: m.id, meetingTitle: m.title, meetingAt: m.createdAt, canEdit: auth.canEdit(req.user, m) });
    }
    res.json(out);
  }),
);

api.get("/meetings/:id", load, (req, res) => res.json(meetings.view(req.meeting, { full: true })));

api.patch(
  "/meetings/:id",
  loadEdit,
  wrap(async (req, res) => {
    const m = req.meeting;
    if (typeof req.body.shared === "boolean") m.shared = req.body.shared;
    if (typeof req.body.title === "string" && req.body.title.trim()) {
      m.title = req.body.title.trim();
      m.autoTitle = false;
    }
    if (req.body.speakers && typeof req.body.speakers === "object") {
      m.speakerNames ||= {};
      for (const [label, name] of Object.entries(req.body.speakers).slice(0, 50)) {
        m.speakerNames[String(label).slice(0, 40)] = String(name).slice(0, 80);
        const s = m.summary?.speakers?.find((x) => x.label === label);
        if (s) s.name = String(name);
      }
    }
    if (req.body.actionItems) {
      const list = actions.sanitize(req.body.actionItems);
      if (!list) return res.status(400).json({ error: "actionItems must be an array" });
      // keep task links made by automation
      const prev = new Map((m.actionItems || []).map((x) => [x.id, x.taskId]));
      m.actionItems = list.map((x) => (prev.get(x.id) ? { ...x, taskId: prev.get(x.id) } : x));
    }
    const saved = await meetings.save(m);
    if (req.body.actionItems) await workspace.syncActionItemsToTasks(saved).catch((e) => console.error("[tasks]", e));
    res.json(meetings.view(saved, { full: true }));
  }),
);

api.delete(
  "/meetings/:id",
  loadEdit,
  wrap(async (req, res) => {
    await meetings.remove(req.params.id);
    res.status(204).end();
  }),
);

api.post(
  "/meetings/:id/reprocess",
  loadEdit,
  wrap(async (req, res) => {
    const m = req.meeting;
    const summaryOnly = req.body?.step === "summary" && m.transcript;
    m.status = summaryOnly ? "summarizing" : "transcribing";
    await meetings.save(m);
    processMeeting(m.id, { skipTranscription: summaryOnly });
    res.json(meetings.view(m));
  }),
);

api.get(
  "/meetings/:id/media/:kind",
  load,
  wrap(async (req, res) => {
    if (!meetings.MEDIA[req.params.kind] || !req.meeting.media[req.params.kind]) return res.sendStatus(404);
    await meetings.sendMedia(req.params.id, req.params.kind, req, res);
  }),
);

api.get("/meetings/:id/export.md", load, (req, res) => {
  const name = req.meeting.title.replace(/[^\w.-]+/g, "_").slice(0, 60) || "meeting";
  res.type("text/markdown").attachment(`${name}.md`).send(meetings.toMarkdown(req.meeting));
});

api.post(
  "/meetings/:id/ask",
  load,
  wrap(async (req, res) => {
    const question = String(req.body?.question || "").trim();
    if (!question) return res.status(400).json({ error: "question is required" });
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      await ask({ meetings: [req.meeting], question, history: req.body.history || [], onText: (t) => send("text", t) });
      send("done", {});
    } catch (e) {
      send("error", { message: e.message });
    }
    res.end();
  }),
);

// Import an existing recording (audio/video file) or a transcript (.vtt/.srt/.txt)
api.post(
  "/import/media",
  wrap(async (req, res) => {
    // Vercel Functions accept request bodies up to 4.5 MB.
    if (isServerless && Number(req.headers["content-length"] || 0) > 4.4 * 1024 * 1024)
      return res
        .status(413)
        .json({
          error:
            "Files over 4.4 MB can't be uploaded to this deployment. Import the transcript (.vtt/.srt) instead, or run MeetMind on a server for large files.",
        });
    const kind = String(req.headers["content-type"] || "").startsWith("video/") ? "video" : "audio";
    const m = await meetings.create({ title: req.query.title || "Imported recording", source: "upload", owner: req.user });
    await meetings.writeUpload(m.id, kind, req);
    const ready = await meetings.get(m.id);
    ready.status = "transcribing";
    await meetings.save(ready);
    processMeeting(m.id);
    res.status(201).json(meetings.view(ready));
  }),
);

api.post(
  "/import/transcript",
  wrap(async (req, res) => {
    const text = String(req.body?.text || "");
    if (!text.trim()) return res.status(400).json({ error: "text is required" });
    const m = await meetings.create({ title: req.body.title || "Imported transcript", source: "transcript", owner: req.user });
    m.transcript = parseTranscript(text);
    m.durationSec = Math.round(m.transcript.segments.at(-1)?.end || 0);
    m.status = "summarizing";
    await meetings.save(m);
    processMeeting(m.id, { skipTranscription: true });
    res.status(201).json(meetings.view(m));
  }),
);

// ---- Workspace: home, tasks & follow-ups, team, calendar -----------------------
api.get("/home", wrap(async (req, res) => res.json(await workspace.home(req.user, String(req.query.today || "")))));
api.get("/team/members", wrap(async (_req, res) => res.json(await workspace.members())));
api.get("/calendar", wrap(async (req, res) => res.json(await workspace.calendar(req.user))));
api.post("/calendar", wrap(async (req, res) => res.json({ saved: await workspace.saveCalendar(req.user, req.body?.events) })));
api.get(
  "/tasks",
  wrap(async (req, res) => res.json(await tasks.list(req.user, { scope: String(req.query.scope || "mine"), kind: req.query.kind }))),
);
const withAssignee = async (body) => {
  if (body?.assigneeId) {
    const who = (await workspace.members()).find((u) => u.id === body.assigneeId);
    if (!who) throw Object.assign(new Error("Unknown assignee"), { status: 400 });
    body.assigneeName = who.name;
  }
  return body || {};
};
// ---- Tickets (Azure Boards + Teams) ------------------------------------------------
api.get("/tickets/settings", wrap(async (req, res) => res.json(await tickets.publicSettings(auth.isAdmin(req.user)))));
api.get("/tickets", wrap(async (_req, res) => res.json(await tickets.list())));
api.post("/tickets/draft", wrap(async (req, res) => res.json(await tickets.draft(req.body?.text))));
api.post(
  "/tickets",
  wrap(async (req, res) => {
    try {
      res.status(201).json(await tickets.create(req.user, req.body || {}));
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message, ticket: e.ticket });
    }
  }),
);
api.post("/tasks", wrap(async (req, res) => res.status(201).json(await tasks.create(req.user, await withAssignee(req.body)))));
api.patch(
  "/tasks/:id",
  wrap(async (req, res) => {
    const { task, before } = await tasks.update(req.user, req.params.id, await withAssignee(req.body));
    if (task.status !== before.status) await workspace.syncTaskToMeeting(task).catch((e) => console.error("[tasks]", e));
    res.json(task);
  }),
);
api.delete(
  "/tasks/:id",
  wrap(async (req, res) => {
    await tasks.remove(req.user, req.params.id);
    res.status(204).end();
  }),
);
// Turn a meeting action item into a task on someone's list.
api.post(
  "/meetings/:id/action-items/:itemId/task",
  loadEdit,
  wrap(async (req, res) => {
    const m = req.meeting;
    if (!m.actionItems) m.actionItems = actions.items(m).map((a) => ({ ...a }));
    const a = m.actionItems.find((x) => x.id === req.params.itemId);
    if (!a) return res.status(404).json({ error: "action item not found" });
    const members = await workspace.members();
    const who = members.find((u) => u.id === req.body?.assigneeId) || workspace.matchMember(members, a.owner) || members.find((u) => u.id === req.user.id) || req.user;
    const t = await tasks.create(
      req.user,
      { title: a.text, kind: req.body?.kind || "task", due: req.body?.due || workspace.dueFrom(a.due, m.createdAt), visibility: m.shared ? "team" : "private", tags: ["meeting"] },
      { assigneeId: who.id, assigneeName: who.name || who.username, meetingId: m.id, meetingTitle: m.title, actionItemId: a.id },
    );
    a.taskId = t.id;
    await meetings.save(m);
    res.status(201).json(t);
  }),
);

app.use("/api", api);

app.use((err, _req, res, _next) => {
  console.error(err);
  if (!res.headersSent) res.status(err.status || 500).json({ error: err.message });
});

export default app;

if (!isServerless) {
  await meetings.recoverInterrupted((id) => processMeeting(id));
  app.listen(config.port, () => {
    console.log(`MeetMind on ${config.publicUrl}`);
    console.log(
      `  storage: ${config.storage.driver} · transcription: ${config.transcription.provider} · claude: ${config.claude.enabled ? config.claude.model : "off"}`,
    );
    console.log(`  MCP connector: ${config.publicUrl}/mcp${config.mcpToken ? "/<MCP_TOKEN>" : " (no token set!)"}`);
  });
}
