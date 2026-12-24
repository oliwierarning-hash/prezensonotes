# PrezensoNotes

**Meeting notes for Windows that write themselves.** PrezensoNotes records your microphone and your computer's audio (Zoom, Teams, Google Meet, anything), transcribes the conversation with Groq (Whisper) and turns it into structured notes with an action plan using Google Gemini.

Interface in **Polish (default) and English**. 🇵🇱 [Polska wersja README](README.pl.md)

- Two separate audio channels: **you** (microphone) and **them** (system audio), so the transcript knows who said what.
- Works with any call app, with no bot joining the meeting.
- Notes with a summary, topics, decisions, open questions and an action plan. Every point links back to the transcript fragment it came from.
- The app checks the model's work: quotes and deadlines that aren't in the transcript are flagged "to verify" instead of shown as fact.
- Notices when a call app starts using the microphone and asks whether to record.
- Everything is stored locally. Audio is deleted as soon as it's transcribed.

> **Get consent first.** Tell everyone in the meeting you're recording and get their agreement. Recording laws differ by country (in Germany, for example, they are strict). This is not legal advice.

---

## Contents

1. [Requirements](#requirements)
2. [Install](#install)
3. [Connect the APIs (Groq and Gemini)](#connect-the-apis-groq-and-gemini)
4. [Using it on another PC or for another person](#using-it-on-another-pc-or-for-another-person)
5. [How it works](#how-it-works)
6. [Privacy and security](#privacy-and-security)
7. [Everyday use](#everyday-use)
8. [Troubleshooting](#troubleshooting)
9. [Development](#development)

---

## Requirements

- **Windows 10 or 11.** System-audio capture uses a Windows-only feature.
- **[Node.js](https://nodejs.org) 22 or newer** (LTS is fine) and **[Git](https://git-scm.com)**.
- **Headphones** (strongly recommended). Without them your microphone also picks up the other people from your speakers. The app detects most of this echo, but headphones give a much cleaner transcript.
- A **Groq API key** (transcription) and a **Google Gemini API key** (notes). Both have free tiers. See below.

## Install

Open PowerShell in the folder where you want the app and run:

```powershell
git clone https://github.com/oliwierarning-hash/prezensonotes.git
```

```powershell
cd prezensonotes
```

```powershell
npm install
```

```powershell
npm start
```

`npm start` builds the app and opens it. To get a desktop shortcut that opens the last build without a terminal:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
```

The shortcut points at this folder, so don't move the folder afterwards (or run the script again if you do). After pulling updates, run `npm start` once to rebuild.

Closing the window hides the app in the system tray. To quit, right-click the tray icon → **Quit**.

## Connect the APIs (Groq and Gemini)

PrezensoNotes doesn't ship with any keys. Each person uses their own.

### 1. Get a Groq key (transcription)

1. Sign in at [console.groq.com](https://console.groq.com).
2. Open **API Keys** → **Create API Key**, give it a name and copy it (it's shown once).

### 2. Get a Gemini key (notes)

1. Sign in at [aistudio.google.com](https://aistudio.google.com) with a Google account.
2. Click **Get API key** → **Create API key** and copy it.

### 3. Add them in the app

1. Open PrezensoNotes → **Settings** (bottom of the sidebar). Use **PL | EN** to switch the language.
2. Paste the keys into **Groq (transcription)** and **Gemini (notes)** → **Save settings**.
3. Click **Test connections**. It sends a test tone to Groq and a short made-up conversation to Gemini, and tells you if each key and model works. No real recording is sent.

Then run the **Headphone test** in Settings together with the speaker test in Zoom or Meet. Both meters, "Me" and "Others", should move.

**Always enter keys in the app's Settings.** Never put them in a file in this folder, in an issue, or in a chat.

### Models

The defaults are `whisper-large-v3` (Groq) and `gemini-3.8-flash` (Gemini). You can change both in Settings → **Audio and models** if your account offers other models. **Note writing** sets how much the model "thinks": faster or more thorough.

### Cost and data terms

Both providers have free tiers with rate limits; heavier use is billed by the provider on your account. Check each provider's current pricing, data-retention and data-usage terms before recording real meetings. Free tiers can come with different data terms than paid ones.

### Other services and comparing them

In **Settings** you can also choose **DeepInfra** (transcription and notes, one key) or **Qwen** from Alibaba (notes; key and address from the Model Studio console). You only need keys for the services you choose.

`npm run porownaj` tries every service that has a saved key on an invented conversation (`proba/rozmowa.json`) and saves a report in `porownanie`. For your own recording: `npm run porownaj -- "C:\path\recording.mp3"`. That recording goes to **every** service with a saved key, and the report contains the full conversation.

## Using it on another PC or for another person

Everything personal lives **per Windows user**, outside the project folder:

| What | Where |
|---|---|
| Notes, transcripts, settings, queued audio | `%APPDATA%\prezensonotes` |
| API keys | inside `settings.json` in that folder, **encrypted by Windows** for that user account |

This means:

- **New PC or a different person:** install the app as above and enter **their own** keys in Settings. Nothing from your machine is needed or shared.
- **Another Windows user on the same PC:** they get their own empty notes and must enter their own keys. They can't read yours.
- **Keys can't be copied:** they're encrypted with Windows' per-user protection (Electron `safeStorage`, which uses DPAPI). A copied `settings.json` won't decrypt on another account or PC, so re-enter keys there.
- **Moving your notes to a new PC:** quit the app and copy the whole `%APPDATA%\prezensonotes` folder. Then re-enter your keys in Settings on the new PC.
- **Removing a key:** Settings → **Remove key**.

## How it works

```
Microphone ("Me") ─────┐
                       ├─> 16 kHz chunks ─> saved to disk ─> Groq Whisper ─> transcript (SQLite)
System audio ("Them") ─┘                     (queue, retries)                     │
                                                                                   ▼
                          your typed notes ───────────────────────────────> Gemini ─> checks ─> note
```

1. **Capture.** The microphone and the Windows output device (loopback) are recorded as two separate streams, cut into short chunks at pauses in speech.
2. **Queue.** Each chunk is saved to disk first, then sent to Groq. If there's no key or no internet, chunks wait and are sent later, so a meeting is never lost. A chunk's audio file is deleted once its text is saved.
3. **Echo.** Without headphones, your mic hears the other side. The app compares "Me" and "Them" text from the same moment: clear copies are hidden and left out of notes, unsure ones are marked. You can always restore a fragment with **these are my words**.
4. **Notes.** When you click **Create note**, the transcript and your own typed notes go to Gemini with a strict JSON schema and a template (General, 1:1, Client meeting, Voice note).
5. **Checks.** The app verifies the answer: cited fragments must exist, quotes must appear word for word in the transcript or your notes, deadlines must be backed by what was said, and dates must be valid. Anything that fails is shown as **to verify** with the reason.
6. **Meeting detection.** Every few seconds the app reads which apps Windows reports as using the microphone (Zoom, Teams, Webex, browsers). When a call starts it asks whether to record. It never records without your click, and it stops when the call app has released the mic for a minute.

The prompts are in [`prompts/`](prompts/). The verification logic is in [`src/core/verify.ts`](src/core/verify.ts).

## Clients and sending notes to GitHub

Enter the client in a note and the app numbers your conversations with each person (you can correct the number). **Send to Prezenso** saves the note as JSON and Markdown on the `notatki` branch of a private GitHub repository. You need [GitHub CLI](https://cli.github.com) after `gh auth login`, the repository entered in Settings, and an existing `notatki` branch. The transcript, the recording and “My notes” are never sent, and public repositories are refused.

## Privacy and security

- **No keys or personal data are in this repository.** Keys and recordings live only in `%APPDATA%` on each user's PC. [`.gitignore`](.gitignore) also excludes `.env` files, databases, `settings.json` and audio, in case one ends up in the folder.
- **What leaves your computer:** audio chunks go to the chosen transcription service (Groq by default); the transcript and your typed notes go to the chosen notes service (Gemini by default), only when you click Create note or Test connections. A voice correction sends its recording to the transcription service, and the corrected text and the current note to the notes service; the recording is never written to disk. Finished notes go to your private GitHub repository only when you click **Send to Prezenso**. Nothing else is sent anywhere.
- **API keys stay in the main process.** The window's code never sees them; it only asks the main process to make the request.
- **Audio isn't kept.** Each chunk is deleted after its transcription is stored.
- If you fork this project, never commit a `.env`, a `settings.json` or anything from `%APPDATA%\prezensonotes`.

## Everyday use

- **+ New note** starts recording mic and system audio straight away. **Microphone only** is for voice notes.
- Type your own key points while you talk. After the meeting click **Create note**.
- Switch **My notes / Enhanced** to compare. Click **source** next to any point to see the transcript fragment.
- The bars button at the bottom opens the live transcript: search, show hidden echo, delete a fragment.
- The language of a single meeting (Polish, English, German, auto) is at the bottom of its note. The language the notes are written in is **Settings → Notes language**, separate from the interface language.
- The finished note is plain text you can always type in. Enter starts a new point or task, Backspace in an empty line removes it, and everything is saved straight away. Click a task's owner or deadline to change it. The section headings (Summary, Decisions and so on) are fixed. **Correct by voice** records a short message (“the deadline is Thursday, and delete the point about insurance”) and applies it to the note. You see what was heard, and **Undo** (or Ctrl+Z) goes back, also over several changes, until you close the app. Points you didn't mention stay untouched.
- **Copy** / **Save to file** export the note as Markdown. **Copy transcript** copies it with speaker roles.
- Recording stops automatically after 15 minutes of silence, when the computer sleeps, or when the call app stops using the mic.

## Troubleshooting

- **"Others" meter doesn't move.** The call app is probably playing on a different device than the Windows default output. Headsets often appear twice (default device and "communications device"). Set the same device for both in Windows sound settings, or pick it in Zoom/Meet.
- **Windows blocks `electron.exe` or the build tools.** Smart App Control or an application-control policy can block unsigned files in `node_modules`. You can allow them or turn the protection off yourself in Windows Security. Only do this if you're comfortable with the trade-off, as it lowers protection for the whole PC.
- **`npm install` fails while unpacking Electron.** The same policies can block Electron's unpacking step. Download the matching `electron-v<version>-win32-x64.zip` from [Electron's GitHub releases](https://github.com/electron/electron/releases), check its SHA-256 against the release's `SHASUMS256.txt`, and extract it into `node_modules\electron\dist`.
- **"No Groq key" / "No Gemini key".** Add the key in Settings and click **Test connections**.
- **Rate limit messages.** Free tiers have per-minute limits. The app waits and retries by itself.

## Development

```powershell
npm test
```

builds everything and runs the logic tests (audio chunking, echo detection, quote and deadline checks, the transcription queue, Gemini response handling, translations).

```
src/
  main/       Electron main process: windows, tray, database, keys, Groq and Gemini calls
  renderer/   React interface, recording, the small indicator and prompt windows
  core/       logic shared and tested without Electron (chunker, echo, verify, markdown)
  shared/     types and translations (src/shared/i18n.ts)
prompts/      system prompt and JSON schema for the notes
scripts/      desktop shortcut helper
```

To add an interface language, add a dictionary to [`src/shared/i18n.ts`](src/shared/i18n.ts). TypeScript checks that it has every key.

**Status:** personal project, Windows only, no installer yet, and the app isn't code-signed. Transcription and note quality depend on the providers and your audio setup.

## License

[MIT](LICENSE): you may use, copy, change and share this code, including commercially, as long as you keep the copyright notice and license text. It comes with no warranty.
