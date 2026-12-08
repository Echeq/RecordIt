# Two-Lane Live — User Flow

This is the shipped user flow. The node count is 13, within the 15-node limit.
The flow covers the placeholder shell, the RecordIt entry, the loading screen,
the Local versus Cloud branch, and the current study-pack gap.

```mermaid
%% Node count: 13 nodes (A-M), limit 15.
flowchart TD
  A([App open]) --> B[Schedule / Notes<br/>empty placeholder]
  B -->|Tools tab| C[Tools catalog]
  C -->|RecordIt| D[RecordIt hub<br/>Record now / Saved / Settings]
  D -->|Record now| E[Choose language pair]
  E --> F[Loading<br/>engine / model / mic / warm-up]
  F -->|Error-<description>| E
  F --> G[Consent gate]
  G --> H{Processing mode}
  H -->|Local| I[Live<br/>in-browser Whisper + lane]
  H -->|Cloud AI| J[Live<br/>proxy translation + lane]
  I --> K[Pause / resume / stop]
  J --> K
  K --> L[Saved / study pack]
  D -->|Saved| L
  L --> M[Demo replay pack only<br/>live pack pending]
```

Schedule and Notes are the same empty placeholder ("You haven't followed
github.com/ECHEQ/"). The working app is under **Tools → RecordIt**. The loading
screen prepares the engine, model, microphone and pipeline, shows progress and a
dismissible device warning, and bounces back to pair selection with an
`Error-<description>` banner on failure. Local mode transcribes in the browser;
Cloud AI sends translation through the companion proxy. After a real recording
the live session stops cleanly, but a study pack is **not generated yet**:
"Saved" and "View study pack" only show a pack produced by demo replay.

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
- **Settings** (`/recordit/settings`) — choose **On-device** or **Cloud AI**.
  On the web, On-device shows the Local model selector; Cloud AI shows the AI API
  section with provider pills, key, base URL, models, admin token and the
  remember switch.
- **Saved** (`/recordit/saved`) — the latest demo-replay pack with its session
  id, date and provenance, or an empty state that returns to pair selection.
- **Consent + Live** — consent gate followed by recorder controls, the
  transcript, one translated lane, pause/resume, stop, and degraded banners.
- **Study pack** (`/study`) — summary, glossary, dates, flashcards, quiz,
  off-topic items, citations and export, when a demo-replay pack exists. Live
  packs are pending.
- **Demo** (`/demo`) — fixture replay and preflight checks, reachable only from
  the RecordIt hub.

The RecordIt, loading, live and study-pack routes sit above the tab bar, so the
bar keeps its place while the user prepares or records.
