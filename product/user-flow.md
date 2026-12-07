# Two-Lane Live — User Flow

This is the implemented user flow for the MVP, including the degraded and
recovery branches. The node count is 15, at the 15-node limit.

```mermaid
%% Node count: 15 nodes (A-N plus O), limit 15.
flowchart TD
  A([App open]) --> B[Schedule tab]
  B -->|Record a lecture| C[Consent gate]
  B -->|Tools > RecordIt| O[RecordIt hub]
  O -->|Record now| C
  O -->|Open demo| N[Demo replay]
  C -->|Granted| D[Preflight checks]
  C -->|Denied| L[Degraded: no processing]
  D -->|Fail| L
  D -->|Pass| E[Live: Chinese transcript + one EN/ES lane]
  E --> F[Pause / resume / stop]
  F --> G[Post-class pack job]
  G --> H{Cloud allowed and healthy?}
  H -->|Yes| J[Study pack with citations]
  H -->|No| I[Local extractive pack]
  I --> J
  N --> J
  J --> K[Export LecturePack JSON v1]
  L --> M[Recovery: retry or local fallback]
  M -->|Retry| G
  M -->|Local fallback| I
```

The degraded node covers an unavailable ASR engine, a missing translation
model, offline operation, and denied cloud consent. The recovery node covers a
job retry, transcript stitching after an ASR restart, and the local extractive
fallback. The demo node reaches the same study-pack screen without a
microphone or network.

## Screen map

The prototype is the running app. A four-tab bottom bar holds the main
destinations, and the RecordIt screens, live session, demo and study pack are
pushed screens above it:

- **Schedule** (`/`) — today's date and week strip, a Record a lecture action,
  and recent study packs. Recording pushes the live session.
- **Notes** (`/notes`) — a blank social feed placeholder. There are no accounts
  and no posts: the screen shows "You haven't followed github.com/ECHEQ/" and
  open space. Study packs do not appear here.
- **Tools** (`/tools`) — the app catalog. RecordIt is the only active app and
  opens the RecordIt hub; Lab, iXuanxiu, 1037.wiki, 1037.life and Badminton with
  You are shown muted and disabled.
- **Me** (`/me`) — profile summary, data-handling and privacy notes, and app
  information.

Pushed screens:

- **RecordIt hub** (`/recordit`) — Record now, Saved, Settings, and a small
  Demo & diagnostics link. It is the only entry point to the demo.
- **Record now** (`/recordit/record`) — two pair sections, for Chinese
  students (English → Chinese) and foreign students (Chinese → English,
  Chinese → Spanish), then start the live session. The default pair is
  English → Chinese.
- **Saved** (`/recordit/saved`) — the latest completed study pack with its
  session id, date and provenance, or an empty state that returns to pair
  selection.
- **Settings** (`/recordit/settings`) — choose the processing mode:
  on-device (phone power, default) or cloud AI through the companion proxy.
  The screen also notes that speech recognition stays on-device in this MVP and
  that a failed recording needs the development client rebuilt.
- **Consent + Live** — consent gate followed by recorder controls, the Chinese
  transcript, one translated lane, and degraded banners.
- **Study pack** — summary, glossary, dates, flashcards, quiz, off-topic items,
  citations, and export.
- **Demo** (`/demo`) — fixture replay and preflight checks, reachable only from
  the RecordIt hub.

The RecordIt, live and study-pack routes sit above the tab bar, so the bar keeps
its place while the user records or reads a pack.
