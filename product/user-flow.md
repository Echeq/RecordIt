# Two-Lane Live — User Flow

This is the implemented user flow for the MVP, including the degraded and
recovery branches. The node count is 14, inside the 15-node limit.

```mermaid
%% Node count: 14 nodes (A-N), limit 15.
flowchart TD
  A([App open]) --> B[Home]
  B -->|Start a live session| C[Consent gate]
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

The prototype is the running app; these are its five screens:

- **Home** — start a live session or open the demo.
- **Consent** — consent gate inside the live route; granted scopes are stored
  before recording.
- **Live** — recorder controls, Chinese transcript, one translated lane, and
  degraded banners.
- **Study pack** — summary, glossary, dates, flashcards, quiz, off-topic items,
  citations, and export.
- **Demo** — preflight, failure-state preview, fixture replay, and a link to the
  generated study pack.
