# MeetMind Desktop

A tray app for Windows and macOS. When a Teams meeting starts, it offers to record it, saves the recording on your computer and syncs it to MeetMind, which produces the transcript and action items.

| | |
|---|---|
| **Runs in the tray** | Starts with your computer and keeps watching. |
| **Spots the meeting** | Recognises Teams (also Zoom, Google Meet and Webex) from the meeting window and, on Windows, from which app is using the microphone. |
| **Names the meeting** | Matches it to your Outlook/Teams calendar for the subject, organizer and attendees. |
| **Asks or records automatically** | Shows a pop-up: **Record** / **Not this one** / **Always record**. |
| **Recording bar** | A floating bar shows the timer, a mic mute button and **Stop**. Recording stops 30 s after the meeting window closes. |
| **Stores locally** | `Documents/MeetMind/<date time - meeting>/`: `recording.webm`, `meeting.json`, and later `notes.md` with the transcript and action items. |
| **Syncs** | Uploads live while you record. If you're offline, it uploads later. |
| **Reminders** | "Weekly sync starts in 1 min — click to join & record". |

## Install

Download the installer from the repository's **Releases** page. GitHub Actions builds it on every change to `desktop/`.

- **Windows:** run `MeetMind-Setup-x.y.z.exe`. The installer is unsigned, so if SmartScreen warns you, click **More info → Run anyway**.
- **Mac:** open the `.dmg` and drag MeetMind into Applications. The first time, right-click the app and choose **Open**. When asked, allow **Microphone** and **Screen Recording** (macOS needs the latter to read window titles).

On first launch:
1. **Settings → MeetMind account → Sign in**, with the same username and password as the web app.
2. **Settings → Calendar**: paste your Outlook calendar's ICS link (Outlook on the web → Settings → Calendar → Shared calendars → Publish a calendar → ICS). If your IT department allows it, connect Microsoft 365 instead.

## Audio

- **Windows:** records the other participants through Windows system audio (this works with headphones too), plus your microphone.
- **macOS:** apps can't record system audio directly. Install the free [BlackHole 2ch](https://existential.audio/blackhole/) driver and create a Multi-Output Device (your headphones + BlackHole) in Audio MIDI Setup. MeetMind detects BlackHole automatically. Without it, only your microphone is recorded.

## Develop

```bash
cd desktop
npm install
npm start
```

```bash
npm run dist:win
```

```bash
npm run dist:mac
```

Building the Windows installer needs Windows (or Wine); building the Mac one needs a Mac.

End-to-end test (Linux with Xvfb and a window manager): `test/run.js` simulates a Teams meeting window and a test calendar, then checks detection → pop-up → recording → live upload → automatic stop → local files.
