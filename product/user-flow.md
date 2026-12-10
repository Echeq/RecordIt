# RecordIt — User Flow

This is the shipped user flow. The node count is 15, within the 15-node limit.
The flow covers the placeholder shell, the RecordIt entry, the loading screen,
the two independent pipeline choices (ASR and translation), and the study pack
generated when the session stops.

```mermaid
%% Node count: 15 nodes (within the 15-node limit).
flowchart TD
  A([App open]) --> B[Schedule / Notes<br/>empty placeholder]
  B -->|Tools tab| C[Tools catalog]
  C -->|RecordIt| D[RecordIt hub<br/>Record now / Saved / Settings]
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
  K --> L[Saved / study pack<br/>generated on stop · DEMO badge on replay packs]
  D -->|Saved| L
```

Schedule and Notes are the same empty placeholder ("You haven't followed
github.com/ECHEQ/"). The working app is under **Tools → RecordIt**. The loading
screen prepares the engine, model, microphone and pipeline, shows progress and a
dismissible device warning, and bounces back to pair selection with an
`Error-<description>` banner on failure. **Settings** exposes two independent
groups — **Voice → Transcription** and **Translation + Study Pack** — and any
combination is allowed. Local ASR transcribes in the browser; API ASR posts
segments to the proxy (experimental, OpenAI tested). Local translation uses
ML Kit on native (native only, so the web must use API); API translation calls
the provider through the companion proxy. When a real recording stops, the app
generates a study pack for that session: the live screen shows "Generating
study pack…" and then enables **View study pack**. The local extractive
provider runs unless **Translation + Study Pack** is **API** and the learner
ticked **cloud summary** in the consent gate, which routes the pack through
the proxy, with a local retry when the cloud run fails. If generation fails,
the screen shows the reason and **Retry study pack**; a recording with no
transcript says so instead of showing a pack. A pack from demo replay carries
a DEMO badge; a pack from a real recording carries none.

## Screen map

The prototype is the running app. A four-tab bottom bar holds the main
destinations, and the RecordIt, loading, live and study-pack screens are pushed
above it:

- **Schedule** (`/`) — today's date and week strip plus the empty placeholder.
  It is not a working feed.
- **Notes** (`/notes`) — the same empty placeholder ("You haven't followed
  github.com/ECHEQ/"). There are no accounts and no posts.
- **Tools** (`/tools`) — the app catalog. RecordIt is the only active app and
  opens the RecordIt hub; Lab, iXuanxiu, 1037.wiki, 1037.life and Badminton with
  You are shown muted and disabled.
- **Me** (`/me`) — profile summary, data-handling and privacy notes, and app
  information.

Pushed screens:

- **RecordIt hub** (`/recordit`) — Record now, Saved, Settings, and a small
  Demo & diagnostics link. It is the only entry point to the demo.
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
  model selector on web) or API (server transcription; experimental, OpenAI
  tested). **Translation + Study Pack** picks Local (native ML Kit + local
  extractive pack; web must use API) or API (provider pills, key, base URL, chat
  and transcription models, admin token and the remember switch).
- **Saved** (`/recordit/saved`) — the latest pack with its session id, date
  and provenance, from a real recording or from demo replay (with a DEMO
  badge), or an empty state that returns to pair selection.
- **Consent + Live** — consent gate followed by recorder controls, the
  transcript, one translated lane, pause/resume, stop, and degraded banners.
- **Study pack** (`/study`) — summary, glossary, dates, flashcards, quiz,
  off-topic items, citations and export, for the pack of a real recording or
  a demo replay; a replay pack carries a DEMO badge.
- **Demo** (`/demo`) — fixture replay and preflight checks, reachable only from
  the RecordIt hub.

The RecordIt, loading, live and study-pack routes sit above the tab bar, so the
bar keeps its place while the user prepares or records.
