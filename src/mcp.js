// MCP server so Claude (claude.ai connector, Claude Desktop, Claude Code) can
// pull your meetings, notes and transcripts straight into a conversation.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { items as actionItems } from "./actions.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import * as meetings from "./meetings.js";
import { config } from "./config.js";
import { canView, isAdmin } from "./auth.js";
import * as deploy from "./deploy.js";
import * as workspace from "./workspace.js";
import * as tickets from "./tickets.js";

const text = (t) => ({ content: [{ type: "text", text: t }] });
const link = (m) => `${config.publicUrl}/#/m/${m.id}`;

function line(m) {
  return `- ${m.id} | ${m.title} | ${m.createdAt.slice(0, 16).replace("T", " ")} | ${meetings.fmtTime(m.durationSec)} | ${m.status}`;
}

// Turns the knowledge assistant's JSON reply into readable text, whatever its exact shape.
export function formatKbAnswer(data) {
  if (typeof data === "string") return data;
  const answer = data?.answer ?? data?.response ?? data?.result ?? data?.text ?? data?.output ?? data?.data?.answer;
  const srcs = data?.sources ?? data?.results ?? data?.documents ?? data?.matches ?? data?.chunks ?? data?.data?.sources ?? [];
  if (answer == null && !srcs.length) return JSON.stringify(data, null, 2);
  const out = [typeof answer === "string" ? answer : answer != null ? JSON.stringify(answer, null, 2) : ""];
  const list = [].concat(srcs).slice(0, 10).map((s, i) => {
    if (typeof s === "string") return `${i + 1}. ${s}`;
    const title = s.title || s.name || s.source || s.file || s.document || s.metadata?.title || s.metadata?.source || `Source ${i + 1}`;
    const url = s.url || s.link || s.metadata?.url || "";
    const score = typeof s.score === "number" ? ` (score ${s.score.toFixed(2)})` : "";
    const body = String(s.content || s.text || s.snippet || s.chunk || s.page_content || "").replace(/\s+/g, " ").slice(0, 600);
    return `${i + 1}. ${title}${score}${url ? ` — ${url}` : ""}${body ? `\n   ${body}` : ""}`;
  });
  if (list.length) out.push(`\nSources:\n${list.join("\n")}`);
  return out.join("\n").trim();
}

async function askKnowledgeBase(question, top_k) {
  const r = await fetch(config.kb.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(config.kb.token ? { Authorization: `Bearer ${config.kb.token}` } : {}) },
    body: JSON.stringify({ question, top_k }),
    signal: AbortSignal.timeout(55_000),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`Knowledge assistant returned ${r.status}: ${body.slice(0, 300)}`);
  try {
    return formatKbAnswer(JSON.parse(body));
  } catch {
    return body;
  }
}

function buildServer(user) {
  const visible = async () => (await meetings.list()).filter((m) => canView(user, m));
  const server = new McpServer({ name: "meetmind", version: "1.0.0" });

  server.registerTool(
    "list_meetings",
    {
      title: "List meetings",
      description: "List recorded meetings, newest first. Optionally filter by text in the title or notes.",
      inputSchema: { query: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
    },
    async ({ query, limit = 20 }) => {
      let all = await visible();
      if (query) {
        const q = query.toLowerCase();
        all = all.filter((m) => `${m.title} ${JSON.stringify(m.summary || {})}`.toLowerCase().includes(q));
      }
      const rows = all.slice(0, limit).map(line);
      return text(rows.length ? `id | title | date | duration | status\n${rows.join("\n")}` : "No meetings found.");
    },
  );

  server.registerTool(
    "get_latest_meeting",
    {
      title: "Get latest meeting",
      description: "Get notes and full transcript of the most recent finished meeting.",
      inputSchema: {},
    },
    async () => {
      const m = (await visible()).find((x) => x.status === "ready");
      if (!m) return text("No finished meetings yet.");
      const hint = m.summary
        ? ""
        : "\n\n(No notes generated yet: write the summary, decisions and action items from the transcript above.)";
      return text(`${meetings.toMarkdown(m)}\n\nLink: ${link(m)}${hint}`);
    },
  );

  server.registerTool(
    "get_meeting",
    {
      title: "Get meeting",
      description: "Get a meeting's notes (summary, decisions, action items) and, optionally, its full transcript.",
      inputSchema: { id: z.string(), include_transcript: z.boolean().optional() },
    },
    async ({ id, include_transcript = true }) => {
      const found = await meetings.get(id);
      const m = found && canView(user, found) ? found : null;
      if (!m) return { ...text(`Meeting ${id} not found.`), isError: true };
      const md = include_transcript ? meetings.toMarkdown(m) : meetings.toMarkdown({ ...m, transcript: null });
      return text(`${md}\n\nStatus: ${m.status}${m.error ? ` (${m.error})` : ""}\nLink: ${link(m)}`);
    },
  );

  server.registerTool(
    "search_transcripts",
    {
      title: "Search transcripts",
      description: "Full-text search across all meeting transcripts. Returns matching lines with timestamps.",
      inputSchema: { query: z.string(), limit: z.number().int().min(1).max(200).optional() },
    },
    async ({ query, limit = 50 }) => {
      const q = query.toLowerCase();
      const hits = [];
      for (const m of await visible()) {
        for (const s of m.transcript?.segments || []) {
          if (s.text.toLowerCase().includes(q)) {
            hits.push(
              `${m.id} (${m.title}) [${meetings.fmtTime(s.start)}] ${s.speaker ? `${meetings.speakerName(m, s.speaker)}: ` : ""}${s.text}`,
            );
            if (hits.length >= limit) break;
          }
        }
        if (hits.length >= limit) break;
      }
      return text(hits.length ? hits.join("\n") : `No transcript lines mention "${query}".`);
    },
  );

  server.registerTool(
    "list_action_items",
    {
      title: "List action items",
      description: "Collect action items from recent meetings, optionally for one owner.",
      inputSchema: { owner: z.string().optional(), limit_meetings: z.number().int().min(1).max(100).optional() },
    },
    async ({ owner, limit_meetings = 10 }) => {
      const rows = [];
      for (const m of (await visible()).filter((x) => x.actionItems?.length || x.summary).slice(0, limit_meetings)) {
        for (const a of actionItems(m)) {
          if (owner && !(a.owner || "").toLowerCase().includes(owner.toLowerCase())) continue;
          rows.push(
            `- [${a.done ? "x" : " "}] ${a.text}${a.owner ? ` — ${a.owner}` : ""}${a.due ? ` (due ${a.due})` : ""}  · ${m.title}, ${m.createdAt.slice(0, 10)}`,
          );
        }
      }
      return text(rows.length ? rows.join("\n") : "No action items found.");
    },
  );

  server.registerTool(
    "save_calendar",
    {
      title: "Save my calendar to MeetMind",
      description:
        "Store the user's upcoming meetings in MeetMind (replaces the previous list). Use this to sync a calendar read from another tool, e.g. Outlook/Microsoft 365 events for today through the next 7 days. MeetMind shows them on Home and uses them to name recordings.",
      inputSchema: {
        events: z
          .array(
            z.object({
              subject: z.string(),
              start: z.string().describe("ISO 8601 date-time with offset, e.g. 2026-12-23T10:00:00+05:30"),
              end: z.string().optional(),
              organizer: z.string().optional(),
              attendees: z.array(z.string()).optional(),
              joinUrl: z.string().optional().describe("Teams/Zoom/Meet join link if present"),
              id: z.string().optional(),
            }),
          )
          .max(300),
      },
    },
    async ({ events }) => {
      const rows = events.map((e) => {
        const plat = /teams/i.test(e.joinUrl || "") ? "Teams" : /zoom/i.test(e.joinUrl || "") ? "Zoom" : /meet\.google/i.test(e.joinUrl || "") ? "Google Meet" : /webex/i.test(e.joinUrl || "") ? "Webex" : "";
        const start = new Date(e.start), end = new Date(e.end || e.start);
        return { ...e, id: e.id || `claude:${e.subject}:${e.start}`, start: start.toISOString(), end: (isNaN(end) ? start : end).toISOString(), platform: plat };
      });
      const n = await workspace.saveCalendar(user, rows);
      return text(`Saved ${n} meeting${n === 1 ? "" : "s"} to MeetMind for ${user.name || user.username}. They now show on Home: ${config.publicUrl}/#/home`);
    },
  );

  server.registerTool(
    "list_ticket_types",
    {
      title: "List ticket types",
      description: "List the ticket types MeetMind can file (Azure Boards project, work item type, template) and the extra fields each one needs. Call before create_ticket.",
      inputSchema: {},
    },
    async () => {
      const st = await tickets.publicSettings(false);
      const rows = st.categories.map((c) => [
        `- ${c.name}: ${c.project || "?"} / ${c.workItemType}${c.parentId ? ` (parent #${c.parentId})` : ""}${c.assignedTo ? `, assigned to ${c.assignedTo}` : ""}`,
        ...(c.fields || []).map((f) => `    · ${f.name}${f.required ? " (required)" : ""}${f.allowed.length ? ` — one of: ${f.allowed.slice(0, 15).join(", ")}` : ""}${f.value ? ` — default ${f.value}` : ""}`),
        ...(c.template ? [`    template: ${c.template.replace(/\n/g, " / ")}`] : []),
      ].join("\n"));
      return text(rows.join("\n") || "No ticket types configured.");
    },
  );

  server.registerTool(
    "create_ticket",
    {
      title: "Create a ticket (Azure Boards + Teams)",
      description:
        "Raise a ticket for another team: creates a work item in Azure Boards and posts it to that team's Teams channel. Types are configured in MeetMind (by default 'Product bug', 'Build upgrade', 'New deployment', 'DevOps request'); for Cloud DevOps requests name the namespace (NS) in the description. Write a clear one-line title and put steps, environment, expected vs actual and customer impact in the description. Confirm the content with the user before calling.",
      inputSchema: {
        type: z.string().describe("Ticket type name, e.g. 'Product bug' or 'Cloud DevOps'"),
        title: z.string().min(3).max(250),
        description: z.string().max(8000).optional(),
        priority: z.number().int().min(1).max(4).optional().describe("1 critical, 2 high, 3 medium (default), 4 low"),
        meeting_id: z.string().optional().describe("Link it to a MeetMind meeting"),
        fields: z.record(z.string()).optional().describe("Extra Azure DevOps fields the type needs, by name or reference name, e.g. {\"Build Version\": \"27R3\"}. See list_ticket_types."),
        parent_id: z.string().optional().describe("Azure Boards parent work item number (e.g. an Epic), overrides the type's default"),
      },
    },
    async ({ type, title, description, priority = 3, meeting_id, parent_id, fields }) => {
      let meetingTitle = null;
      if (meeting_id) {
        const m = await meetings.get(meeting_id);
        if (m && canView(user, m)) meetingTitle = m.title;
      }
      try {
        const t = await tickets.create(user, { category: type, title, description, priority, meetingId: meetingTitle ? meeting_id : null, meetingTitle, parentId: parent_id, fields });
        const lines = [`Ticket created: ${t.title} (${t.category}, P${t.priority})`];
        lines.push(t.adoId ? `Azure Boards: #${t.adoId} ${t.adoUrl}` : t.adoError ? `Azure Boards failed: ${t.adoError}` : "Azure Boards: not configured");
        lines.push(t.teams === "sent" ? "Posted to the team's Teams channel." : t.teams === "failed" ? `Teams post failed: ${t.teamsError}` : "Teams: no channel set for this type");
        return text(lines.join("\n"));
      } catch (e) {
        return { ...text(e.message), isError: true };
      }
    },
  );

  // Code deploy into the Azure Repos folder the Jenkins pipeline builds (admins only).
  if (isAdmin(user)) {
    server.registerTool(
      "deploy_status",
      {
        title: "Show the code deploy target",
        description: "Show where push_code deploys (Azure DevOps org / project / repo / branch / folder), the files currently in that folder, which files are always kept (e.g. Dockerfile) and the last commit. Call before push_code.",
        inputSchema: {},
      },
      async () => {
        try {
          const st = await deploy.status();
          return text([
            `Target: ${st.target}`,
            `Kept on every push: ${st.keep.join(", ") || "none"}`,
            st.commit ? `Last commit: ${st.commit.short} ${st.commit.message?.split("\n")[0] || ""} (${st.commit.author || ""}, ${st.commit.date || ""})` : "No commits in this folder yet.",
            `Files (${st.files.length}):`,
            ...st.files.map((f) => `- ${f}`),
          ].join("\n"));
        } catch (e) {
          return text(`Deploy is not ready: ${e.message}`);
        }
      },
    );
    server.registerTool(
      "push_code",
      {
        title: "Push code to the deploy repo",
        description:
          "Push a set of files into the fixed deploy folder of the Azure Repos repository (default PRESALES - DEMO SHELL / DigitalLead) in one commit, so the Jenkins pipeline can build the Docker image. The folder's current files are replaced: files not in this push are deleted, except the kept ones (e.g. Dockerfile). Paths are relative to the folder (e.g. 'index.html', 'js/app.js'). First call with overwrite=false to see what would change, show that to the user and ask, then call again with overwrite=true only after they agree.",
        inputSchema: {
          files: z.array(z.object({ path: z.string().min(1), content: z.string() })).min(1).max(200),
          message: z.string().max(400).optional().describe("Commit message"),
          overwrite: z.boolean().optional().describe("Set true only after the user confirmed replacing the existing code"),
        },
      },
      async ({ files, message, overwrite = false }) => {
        try {
          if (!overwrite) {
            const p = await deploy.preview(files);
            const lines = [`Target: ${p.target}`, `New: ${p.plan.add.join(", ") || "none"}`, `Replaced: ${p.plan.replace.join(", ") || "none"}`, `Deleted: ${p.plan.remove.join(", ") || "none"}`, `Kept: ${p.plan.keep.join(", ") || "none"}`];
            if (p.missingDockerfile) lines.push("Warning: there is no Dockerfile in the folder or in this push, so the image build will fail.");
            if (!p.needsConfirm) {
              const r = await deploy.push(user, { files, message, confirm: true });
              return text([...lines, `Pushed: commit ${r.short} ${r.commitUrl}`, r.pipelineUrl ? `Run the pipeline: ${r.pipelineUrl}` : ""].filter(Boolean).join("\n"));
            }
            return text([...lines, "", "The folder already has code. Ask the user to confirm, then call push_code again with overwrite=true."].join("\n"));
          }
          const r = await deploy.push(user, { files, message, confirm: true });
          return text([`Pushed to ${r.target}: commit ${r.short}`, r.commitUrl, `Replaced ${r.plan.replace.length}, added ${r.plan.add.length}, deleted ${r.plan.remove.length}, kept ${r.plan.keep.join(", ") || "none"}.`, r.pipelineUrl ? `Run the pipeline: ${r.pipelineUrl}` : ""].filter(Boolean).join("\n"));
        } catch (e) {
          return text(`Push failed: ${e.message}`);
        }
      },
    );
  }

  if (config.kb.url && config.kb.url !== "off") {
    server.registerTool(
      "ask_knowledge_base",
      {
        title: "Ask the product knowledge base",
        description:
          "Ask the BUSINESSNEXT product knowledge assistant a how-to or capability question (e.g. 'How do I create a lead?'). Returns its answer and the source passages it used. Use it for product, configuration and feature questions.",
        inputSchema: {
          question: z.string().min(2).describe("The question, in plain language"),
          top_k: z.number().int().min(1).max(10).optional().describe("How many source passages to use (default 3)"),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async ({ question, top_k = 3 }) => {
        try {
          return text(await askKnowledgeBase(question, top_k));
        } catch (e) {
          const c = e.cause;
          const why = c ? ` (${[c.code, c.message].filter(Boolean).join(": ")})` : "";
          return { ...text(`Knowledge base unavailable: ${e.message}${why} — calling ${new URL(config.kb.url).host} from the MeetMind server`), isError: true };
        }
      },
    );
  }

  return server;
}

// Stateless Streamable HTTP: a fresh server + transport per request.
export async function handleMcp(req, res) {
  const server = buildServer(req.user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
