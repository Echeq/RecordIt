# RecordIt — User Flow

This is the shipped user flow. The node count is 15, within the 15-node limit.
The flow covers the placeholder shell (with the Me tab), the RecordIt entry and
its five hub entries, the loading screen, the two independent pipeline choices
(ASR and translation), the study pack generated when the session stops, and the
saved session screens.

```mermaid
%% Node count: 15 nodes (within the 15-node limit): A B C D E F G H I J Q R S K L.
flowchart TD
  A([App open]) --> B[Schedule / Notes<br/>empty placeholders · Me = Notes shell<br/>with the shared credits]
  B -->|Tools tab| C[Tools catalog]
  C -->|RecordIt| D[RecordIt hub<br/>Record now / Saved / Import transcript / Settings / Credits]
  D -->|Record now| E[Choose language pair]
  E --> F[Loading<br/>engine / model / mic / warm-up]
  F -->|Error-<description>| E
  F --> G[Consent gate]
  G --> H{ASR pipeline}
  H -->|Local| I[Live<br/>local ASR]
  H -->|API| J[Live<br/>API ASR]
  I --> Q{Translation pipeline}
  J --> Q
  Q -->|Local| R[Live<br/>on-device lane / pack]
  Q -->|API| S[Live<br/>API lane / pack]
  R --> K[Pause / resume / stop]
  S --> K
  K --> L[Saved list · session screen<br/>Transcript / Study pack · DEMO badge on replay packs]
  D -->|Saved| L
```

Schedule and Notes are the same empty placeholder ("You haven't followed
github.com/ECHEQ/"); **Me** is the same Notes-style shell and shows the shared
team credits. The working app is under **Tools → RecordIt**, whose hub has five
entries: Record now, Saved, Import transcript, Settings and Credits. **Import
transcript** takes a RecordIt Transcript JSON, saves it as a new session and
offers a back control to the hub. The loading screen prepares the engine,
model, microphone and pipeline, shows progress and a dismissible device
warning, and bounces back to pair selection with an
`Error-<description>` banner on failure. **Settings** exposes two independent
groups — **Voice → Transcription** and **Translation + Study Pack** — and any
combination is allowed. Local ASR transcribes in the browser; API ASR posts
16 kHz PCM buffers to the proxy's `/v1/transcribe`, which calls Alibaba Cloud
Qwen3-ASR (`qwen3-asr-flash`, or `qwen3-asr-flash-realtime` over WebSocket)
with its own DashScope key, separate from the chat provider; buffers are 5 s by
default and 2 s for the realtime model. Local translation uses ML Kit on native
(native only, so the web must use API); API translation calls the provider
through the companion proxy. When a real recording stops, the app
generates a study pack for that session: the live screen shows "Generating
study pack…" and then enables **View study pack**. The pack
(`LecturePack JSON v3`) has three sections — **Important**, **Class content**
and **Extra** — and every entry cites the transcript segments it comes from.
The local extractive provider runs unless **Translation + Study Pack** is
**API** and the learner ticked **cloud summary** in the consent gate, which
routes the pack through the proxy, with a local retry when the cloud run
fails. If generation fails,
the screen shows the reason and **Retry study pack**; a recording with no
transcript says so instead of showing a pack. A pack from demo replay carries
a DEMO badge; a pack from a real recording carries none. The session is saved
on the device: **Saved** lists every saved session, most recent first, and
tapping one opens a session screen with a **Transcript** tab (the whole
transcript, line by line, with its time and its translation) and a **Study
pack** tab. Tapping a citation opens and highlights the matching transcript
line, and the session screen can delete the session from the device. On the
web the saved sessions live in the browser, so clearing its site data removes
them.

## Screen map

The prototype is the running app. A four-tab bottom bar holds the main
destinations, and the RecordIt, loading, live, saved-session and study-pack
screens are pushed above it:

- **Schedule** (`/`) — today's date and week strip plus the empty placeholder.
  It is not a working feed.
- **Notes** (`/notes`) — the same empty placeholder ("You haven't followed
  github.com/ECHEQ/"). There are no accounts and no posts.
- **Tools** (`/tools`) — the app catalog. RecordIt is the only active app and
  opens the RecordIt hub; Lab, iXuanxiu, 1037.wiki, 1037.life and Badminton with
  You are shown muted and disabled.
- **Me** (`/me`) — profile summary, data-handling and privacy notes, app
  information, and the same team GitHub and project-repository credits as the
  Credits screen.

Pushed screens:

- **RecordIt hub** (`/recordit`) — Record now, Saved, Import transcript,
  Settings, Credits, and a small Demo & diagnostics link. It is the only entry
  point to the demo.
- **Record now** (`/recordit/record`) — two pair sections, **For Chinese
  Students** (English → Chinese, the default) and **For Foreign Students**
  (Chinese → English, Chinese → Spanish), then start. A loading failure returns
  here with an `Error-<description>` banner.
- **Loading** (`/recordit/loading`) — engine, model and ready steps, model
  progress, a dismissible device warning about local compute, and a hard
  preparation timeout. It replaces into the live session on success or bounces
  back on failure.
- **Settings** (`/recordit/settings`) — two independent groups. **Voice →
  Transcription** picks Local (browser Whisper / native engine, with the Local
  model selector on web) or API (server transcription with Qwen3-ASR through
  the companion proxy, its own DashScope key and a choice of `qwen3-asr-flash`
  or `qwen3-asr-flash-realtime`). **Translation + Study Pack** picks Local
  (native ML Kit + local extractive pack; web must use API) or API (provider
  pills, chat key, base URL, chat model, admin token and the remember switch).
- **Credits** (`/recordit/credits`) — the two team members' GitHub profiles and
  the project repository; the `Me` tab reuses the same credits block.
- **Import transcript** (`/recordit/import`) — choose a RecordIt Transcript
  JSON and generate a study pack from it; each import is saved as a new
  session. A back control returns to the RecordIt hub.
- **Saved** (`/recordit/saved`) — every session saved on the device, most
  recent first: date, duration, number of transcript lines and whether it has
  a cloud or an on-device study pack. A pack from demo replay stays at the top
  of the list with a DEMO badge. When nothing is saved, an empty state returns
  to pair selection.
- **Session** (`/recordit/session`) — one saved session with two tabs:
  **Transcript** (the whole transcript, line by line, with its time and its
  translation, kept exactly as it was transcribed) and **Study pack** (the
  three sections). Tapping a citation in the study pack opens the matching
  line of the transcript and highlights it. The screen can delete the session,
  which removes its transcript and study pack from the device.
- **Consent + Live** — consent gate followed by recorder controls, the
  transcript, one translated lane, pause/resume, stop, and degraded banners.
- **Study pack** (`/study`) — three sections in this order: **Important**
  (homework, exams with the date as it was stated, highlighted topics),
  **Class content** (topic, summary, key points, glossary) and **Extra**
  (remarks that are not important for study); every entry cites the
  transcript segments it comes from. The screen shows the pack of a real
  recording or a demo replay, with export; a replay pack carries a DEMO
  badge.
- **Demo** (`/demo`) — fixture replay and preflight checks, reachable only from
  the RecordIt hub.

The RecordIt, loading, live, session, study-pack, credits and import routes sit
above the tab bar, so the bar keeps its place while the user prepares or
records.
