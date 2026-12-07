# Two-Lane Live — User Flow

This is the implemented user flow for the MVP, including the degraded and
recovery branches. The node count is 14, inside the 15-node limit.

```mermaid
%% Node count: 14 nodes (A-N), limit 15.
flowchart TD
  A([App open]) --> B[Schedule tab]
  B -->|Record a lecture| C[Consent gate]
  B -->|Open demo| N[Demo replay]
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
destinations, and the live session and study pack are pushed screens above it:

- **Schedule** — today's date and week strip, a Record a lecture action, and
  recent study packs. Recording pushes the live session.
- **Notes** — study packs. The tab opens the most recent pack or an empty state
  that points back to Schedule.
- **Tools** — demo replay, failure-state previews, and diagnostics. Demo replay
  pushes the fixture run and its generated study pack.
- **Me** — profile summary, data-handling and privacy notes, and app
  information.

Pushed screens:

- **Consent + Live** — consent gate followed by recorder controls, the Chinese
  transcript, one translated lane, and degraded banners.
- **Study pack** — summary, glossary, dates, flashcards, quiz, off-topic items,
  citations, and export.

The live and study-pack routes sit above the tab bar, so the bar keeps its
place while the user records or reads a pack.
