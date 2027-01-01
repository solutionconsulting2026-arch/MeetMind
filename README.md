# MeetMind — the team workspace for meetings, tasks and follow-ups

One place for your team's day: **Home** (schedule, KPIs, what's due), **Meetings** (recordings, screen video, transcripts, notes), **Tasks** (list + board) and **Follow-ups**. Every meeting's action items land on the right person's task list automatically.

Records any meeting **from outside the call** — no bot joins. Your browser captures the meeting tab or screen audio plus your microphone. Each recording is transcribed and turned into notes by Claude, then made available **inside Claude** through an MCP connector.

```
Browser (Chrome/Edge)                Server (Node)                          Claude
┌───────────────────────┐   5 s     ┌──────────────────────────┐  MCP   ┌──────────────────────┐
│ tab/system audio + mic│──chunks──▶│ spool ─▶ storage         │◀──────│ claude.ai · Desktop  │
│ MediaRecorder (webm)  │           │ (local disk or S3/R2)    │       │ · Claude Code        │
│ auto-stop on share end│           │ transcribe (Deepgram /   │       └──────────────────────┘
└───────────────────────┘           │  whisper.cpp offline)    │──webhook──▶ Slack / Zapier / n8n
                                    │ Claude Opus 5.5 → notes  │
                                    └──────────────────────────┘
```

## What you get

- **One-click capture** of Google Meet, Teams, Zoom (web or desktop), Webex — anything that plays audio.
- **Crash-safe**: audio uploads every 5 s; a recording survives a closed tab or a server restart.
- **Auto-stop** when you stop sharing or close the meeting tab, then processing starts on its own.
- **Claude notes**: summary, decisions, action items with owners/dates, open questions, chapters, speaker names.
- **Ask Claude** about any meeting (streamed answers with timestamps).
- **Meetings inside Claude**: MCP tools `get_latest_meeting`, `list_meetings`, `get_meeting`, `search_transcripts`, `list_action_items`.
- **Push delivery** after every meeting to Slack, Teams, Zapier, n8n or any webhook.
- **Import** existing recordings or `.vtt/.srt/.txt` transcripts (e.g. Teams/Zoom exports).
- **Storage**: local disk or any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, Backblaze).

## Run it

```bash
npm install
```

```bash
cp .env.example .env
```

Set `DEEPGRAM_API_KEY`, and optionally `ANTHROPIC_API_KEY` (Deepgram is the default transcription engine; for offline use set `TRANSCRIBE_PROVIDER=whisper-local` + `WHISPER_MODEL`), then:

```bash
npm start
```

Open http://localhost:3000 in **Chrome or Edge** (desktop).

Behind a corporate HTTP proxy, start with `NODE_USE_ENV_PROXY=1 npm start` (Node 22.21+) so Deepgram and Claude calls use `HTTPS_PROXY`.

Docker:

```bash
docker build -t meetmind . && docker run -p 3000:3000 --env-file .env -v meetmind-data:/data meetmind
```

## Deploy on Vercel

1. Import the repository into Vercel (framework: Express, detected automatically).
2. Storage → create a **private Blob store** and connect it to the project. The storage driver switches to Vercel Blob by itself.
3. Add the environment variables `DEEPGRAM_API_KEY`, `APP_PASSWORD` and `MCP_TOKEN` (plus `ANTHROPIC_API_KEY` if you have one), then redeploy.

On Vercel, imported files are limited to 4.4 MB per upload. Live recordings are not affected, because they upload in small chunks.

## Deploy on Hostinger (Node.js + MySQL)

MeetMind runs as a Node.js website on any Hostinger Web or Cloud plan.

1. Create a Node.js website. The entry file is `start.cjs` (Hostinger loads it with `require()`) and the Node version is 22.
2. Set up the website's MySQL database in hPanel, or with `hosting_databases_setup-website`. This writes `DB_HOST`, `DB_NAME`, `DB_USER` and `DB_PASSWORD`. MeetMind switches to the **mysql** storage driver by itself when they are present.
3. Add these environment variables:
   - `APP_PASSWORD`, `SESSION_SECRET` and `MCP_TOKEN`
   - `PUBLIC_URL`, the site's https address
   - `TRANSCRIBE_PROVIDER=deepgram` and `DEEPGRAM_API_KEY`

All app data (users, meetings, transcripts, tasks, settings) goes into one table, `mm_docs`, which MeetMind creates on first start. Recordings are stored on disk under `MEDIA_DIR`, which defaults to `~/meetmind-media`. That folder is outside the app folder, so redeploys keep recordings.

## Recording

1. **Start recording** → choose what to share:
   - Browser meeting: the meeting **tab**, tick **Share tab audio**.
   - Desktop app (Zoom/Teams): **Entire screen**, tick **Share system audio** (Windows/ChromeOS; macOS 14.2+ in recent Chrome).
2. Keep **Include my microphone** on so your own voice is captured.
3. Stop sharing (or click **Stop & process**). Notes appear in 1–2 minutes.

> Recording people may require their consent. Announce that the meeting is recorded.

## Desktop app (Teams auto-record)

`desktop/` contains a Windows/Mac tray app. When a Teams meeting starts it offers to record it, names the recording from your Outlook calendar, saves it locally and syncs it here for the transcript and action items. See [desktop/README.md](desktop/README.md). Installers are published under **Releases**.

## Workspace: Home, Tasks, Follow-ups

- **Home — My day**: greeting, KPIs (due today, overdue, follow-ups due, done this week, meetings and hours recorded), today's schedule with Join buttons (synced from the desktop app's calendar), my tasks, follow-ups, recent meetings and action items still to assign.
- **Tasks**: quick-add with natural shortcuts — `Send proposal to Acme @priya friday !high` assigns, dates and prioritises in one line. Group by Overdue / Today / Next 7 days / Later; switch to a drag-and-drop **Board** (To do · In progress · Done). Scopes: assigned to me, created by me, team.
- **Follow-ups**: who to get back to, by when and how (email, call, message). One click **Draft** opens a pre-written email; **Claude** opens claude.ai with a follow-up draft request that includes the meeting's notes; **Snooze** moves it on.
- **Meetings → tasks**: after processing, every action item whose owner matches a teammate (first name, full name or username) becomes their task — "send / email / follow up / call" items become follow-ups. Ticking a task off also ticks the meeting's action item, and the other way round. Any item can be sent to a task list by hand (**→ Task**).
- **⌘K / Ctrl K** command palette (jump anywhere, search meetings and tasks, create a task from what you typed); shortcuts `N` new task, `R` record, `G` then `H/M/T/F` to navigate, `/` search.

## Screen recording

Tick **Record my screen** (web) or keep *Settings › Screen recording* on (desktop). Meetings are mostly slides, documents and faces, so MeetMind records VP9 at a low frame rate with a text-sharpening hint:

| Preset | Resolution | FPS | Size |
|---|---|---|---|
| Efficient (default) | up to 720p | 5 | ~160 MB/hour (often far less for static slides) |
| Balanced | up to 1080p | 10 | ~340 MB/hour |
| High | native | 15 | ~700 MB/hour |

The video streams up in 5-second segments while you record and is **never re-encoded or stitched on the server**: playback serves byte ranges straight from the segments, so hour-long recordings work on serverless hosting too. The desktop app keeps `screen.webm` next to the audio, hides its own pop-ups from the capture, and resumes an interrupted upload from the last byte the server has.

## Action items

### Free AI notes with Groq

No Anthropic key? Create a free key at console.groq.com/keys and paste it under **Team → AI notes** (or set `GROQ_API_KEY`, optionally `GROQ_MODEL`). MeetMind then writes the summary, decisions and action items after every meeting and answers the Ask box. Long meetings are summarised in parts to fit the free tier's limits; transcripts are sent to Groq. If `ANTHROPIC_API_KEY` is set, Claude is used instead.

Each meeting has an editable action-item list: check items off, edit them, set owners, add your own. With `ANTHROPIC_API_KEY` set, Claude writes the list. Without it, MeetMind finds commitments in the transcript ("I'll send…", "Can you…" answered "Sure", "We need to…") and picks up owners and due dates. The **Action items** page lists the open items from every meeting; items owned by teammates also appear on their task lists.

## Team accounts

Set `APP_PASSWORD` to turn on sign-in. The built-in **admin** account signs in with username `admin` and that password, so it can never be locked out.

- **Team & users** (admins): create a user (name, username, role). A temporary password is shown once; the user must choose their own at first sign-in. Admins can reset passwords, disable or enable accounts, promote or demote, and delete.
- **Who sees what**: members see their own meetings plus any meeting shared with the team ("Shared with team" toggle on the meeting). Only the owner or an admin can edit, re-run or delete. Admins see everything.
- **Claude connector**: each user creates a personal connector link under *Connect to Claude*; Claude then sees only that user's meetings. The `MCP_TOKEN` link acts as the admin.
- Passwords are stored as scrypt hashes and connector tokens as SHA-256 hashes (`users/users.json` in storage). Sessions are signed cookies (30 days); set `SESSION_SECRET` to rotate them independently.

## Deploy code to Azure Repos (Jenkins image build)

Admins get a **Deploy** page (`#/deploy`) that pushes a front end into the folder your Jenkins pipeline builds. The default target is `PRESALES - DEMO SHELL` › `main` › `DigitalLead/`.

1. **Add code.** Drop files, a folder or a `.zip`, or describe the page and click **Generate with AI**. You can edit any file before you push.
2. **Push.** MeetMind compares your files with the folder. If the folder already has code, you see what will be deleted, overwritten, added and kept, and you click **Overwrite & push**. The folder is then replaced in a single commit, so the image only contains the new code. The `Dockerfile` (plus anything you add under *Always keep*) is never deleted. A shared top folder in an upload, such as `my-site/index.html`, is stripped, so files land directly in `DigitalLead/`.
3. **Build.** Click **Open Jenkins**, or **Run pipeline** if a Jenkins user and API token are saved and Jenkins can be reached from the internet.

**Token:** the Azure DevOps token needs **Code (Read & write)**. By default the page uses the Tickets token. If that token only has Work Items, create one with Code added and paste it under Deploy › Settings.

**From Claude:** the MCP tools `deploy_status` and `push_code` do the same. Claude previews first and asks before replacing existing code.

## Connect to Claude

The app runs an MCP server at `PUBLIC_URL/mcp/<MCP_TOKEN>`.

- **claude.ai / Claude Desktop**: Settings → Connectors → *Add custom connector* → paste the URL. The server must be reachable from the internet: deploy it, or expose a local run with `cloudflared tunnel --url http://localhost:3000` and set `PUBLIC_URL` accordingly.
- **Claude Code**:

```bash
claude mcp add --transport http meetmind https://your-host/mcp/<MCP_TOKEN>
```

Then ask Claude: *“Summarise my latest meeting and draft the follow-up email.”*

**No Anthropic API key?** Everything still works: notes are written by Claude in your own claude.ai chat, via the connector or the buttons below, on your Claude plan. The API key only adds notes generated on the server automatically and the in-app *Ask Claude* tab.

Other routes into Claude from each meeting page: **Copy for Claude** (full notes + transcript to clipboard) and **Open in Claude** (starts a claude.ai chat with the brief).

## Configuration

All settings are in [`.env.example`](.env.example). Key ones:

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Claude notes + Q&A (`CLAUDE_MODEL`, default `claude-opus-5-5`) |
| `DEEPGRAM_API_KEY` | Default transcription (Deepgram Nova-3, speaker separation, auto language detection) |
| `TRANSCRIBE_PROVIDER=whisper-local` | Optional offline alternative via whisper.cpp + ffmpeg (`WHISPER_MODEL`) |
| `STORAGE_DRIVER=s3` + `S3_*` | Store recordings in a cloud bucket |
| `APP_PASSWORD` | Password-protect the web app |
| `MCP_TOKEN` | Secret in the Claude connector URL |
| `WEBHOOK_URLS` | Push each finished meeting to Slack / automation tools |

Claude calls use server-side refusal fallback (`fallbacks: "default"`), so a declined request is retried on a fallback model automatically.

## Project layout

```
server.js           Express app, REST API, auth
src/meetings.js     meeting store, chunk spooling, markdown export
src/storage.js      local disk / S3-compatible drivers
src/transcribe.js   Deepgram, whisper.cpp, transcript import (.vtt/.srt/.txt)
src/claude.js       structured notes + streamed Q&A
src/pipeline.js     transcribe → notes → webhooks
src/mcp.js          MCP connector for Claude
public/             web app (no build step)
```

### Product knowledge base in Claude

The MeetMind connector also exposes `ask_knowledge_base`, which forwards a question to the
knowledge assistant webhook (`POST {"question","top_k"}`) and returns its answer with sources.
Configure with `KB_ASK_URL` (default: the BUSINESSNEXT knowledge assistant; `off` hides the tool)
and optionally `KB_ASK_TOKEN` (sent as a Bearer token).

### Tickets: Azure Boards + Teams

**Tickets** in the sidebar: pick a type (e.g. *Product bug*, *Cloud DevOps*), type the issue, press
**Create & notify**. MeetMind creates the work item in Azure Boards (Bug → repro steps + severity;
other types → description) and posts an Adaptive Card with an "Open in Azure Boards" button to that
type's Teams channel. Claude can do the same through the connector's `create_ticket` tool.

Admin setup (Tickets → Settings): Azure DevOps organization, project and a personal access token
with **Work Items: Read & write**; per type: work item type, area path, iteration, assignee, tags and a
Teams **Workflows** webhook ("Post to a channel when a webhook request is received"). The token can
also come from `ADO_PAT` (with `ADO_ORG`, `ADO_PROJECT`).

