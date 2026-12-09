# Two-Lane Live — Product Requirements

This document describes the product as it ships today. Anything not listed under
"Shipped" or "In scope" is either explicitly out of scope or still pending. The
primary demo is the **Expo web app** served by the distroless container (web +
companion proxy on port 8080); a native Android/iOS development build is
supported, but the web path is the demo.

**Hackathon category:** Campus Product — a product built from the perspective of
university students' needs.

## Problem

Many courses at HUST are taught in Chinese, which puts international students at
a disadvantage during the lecture itself. Notes taken after class are often
incomplete, shared slides do not capture what the lecturer said, and a plain
audio recording is not enough: it is long, unsearchable, and still in Chinese.
Students need help in the moment (following the lecture) and after class
(turning the lecture into material they can study).

## Target user

- Primary: HUST international students who attend Chinese-taught lectures and
  need a live language aid plus study material afterwards.
- Secondary: any HUST student who wants a structured study pack from a recorded
  lecture, regardless of language background.

No other user segments, personas, or usage numbers are claimed.

## Status

| Area | State | Notes |
| --- | --- | --- |
| Web demo | Shipped | Expo web export plus the companion proxy in one distroless container on port 8080. `http://localhost:8080` is the demo entry point. |
| Native build | Supported | Android/iOS development build via Expo; not the demo path. |
| App shell | Shipped | Hustoday-style four-tab shell: Schedule, Notes, Tools, Me. Schedule and Notes are the same empty placeholder. |
| RecordIt | Shipped | Lives in Tools; hub has Record now, Saved and Settings. |
| Language pairs | Shipped | Chinese → English, Chinese → Spanish (For Foreign Students), English → Chinese (For Chinese Students, default). |
| Local mode | Shipped | In-browser Whisper with vendored engine and models (Balanced ~50 MB, Accurate ~250 MB), model selector in Settings. |
| Loading screen | Shipped | Engine/model/mic/warm-up steps, progress, dismissible device warning, and `Error-<description>` bounce back to pair selection. |
| Live session | Shipped | Instant start (mic pre-acquired, pipeline warmed), pause/resume, stop with hard timeouts. |
| Cloud AI | Shipped (stub-verified) | Translation is wired through the proxy to an OpenAI-compatible provider; providers OpenAI, DeepSeek, PPIO (`zai-org/glm-5.3-flash`) and Generic. In **stub mode the translated lane is labeled Mock**. **Real-provider translation is pending validation with a valid key.** The study-pack endpoint exists, but live-session wiring is pending. |
| Settings auth | Shipped | Admin token protects POST/DELETE; GET status is public. |
| Demo replay | Shipped | Deterministic replay of a fixture lecture with the local extractive provider. |
| Live-session study pack | **Not yet shipped** | The pipeline, `LecturePack JSON v1`, citations, local extractive fallback and demo replay exist, but a real recording does not generate a pack yet. "View study pack" and "Saved" only show a pack produced by demo replay. |
| Hustoday code integration | **Not yet shipped** | The app borrows the visual shell only; no Hustoday code is integrated. |
| Cross-session memory | **Not yet shipped** | Each session is independent; no learner profile or history. |
| Accounts / cloud sync | **Not yet shipped** | No login, no server-side history. |

## Product

Two-Lane Live is a consented, one-tap lecture recorder inside a Hustoday-style
web shell. The working app lives under **Tools → RecordIt**; Schedule and Notes
are placeholders ("You haven't followed github.com/ECHEQ/"), and Me holds
profile and privacy copy.

The flow is:

1. **Record now** in the RecordIt hub.
2. Choose a language pair, grouped **For Chinese Students** (English → Chinese,
   the default) and **For Foreign Students** (Chinese → English, Chinese →
   Spanish).
3. A **loading screen** prepares the engine and model, acquires the microphone
   and warms the pipeline, showing step progress and a dismissible device
   warning. Failures show briefly and bounce back to pair selection with an
   `Error-<description>` banner.
4. Accept the **consent** gate.
5. A **live session** shows the transcript and the translated lane, with
   pause/resume and stop.
6. **Saved / study pack** shows the latest pack. Today that pack comes from demo
   replay only; live-session generation is pending.

RecordIt → Settings has **two independent pipeline groups**, and any combination
is allowed:

- **Voice → Transcription** — **Local** uses in-browser Whisper (the engine and
  models ship with the app origin; audio never leaves the device) or the
  platform engine on native. **API** sends short segments to the proxy's
  `/v1/transcribe`; it is experimental and **only OpenAI has been tested**.
- **Translation + Study Pack** — **Local** uses ML Kit on native plus the local
  extractive pack; on the web translation is native-only, so switch this group
  to API. **API** calls an OpenAI-compatible chat provider
  (OpenAI/DeepSeek/PPIO/Generic) through the proxy.

Consent gates each cloud path: API transcription requires **Use cloud
transcription**, API translation defaults the cloud-translation consent on when
a provider is configured, and the admin token protects key mutations.

Provider presets are **OpenAI**, **DeepSeek**, **PPIO**
(`zai-org/glm-5.3-flash`) and **Generic (custom base URL)**. Keys are set at
runtime in Settings and held in proxy memory (optionally mirrored to this
browser's `localStorage`).

## Demo script (5 minutes)

Before the demo, confirm the demo runs on the tested browser (Brave/Chromium on
Linux desktop, `http://localhost:8080`) and that **Translation + Study Pack** is
set to **API**; on the web, on-device translation is native-only.

1. **Shell (0:00–0:30).** Open the web demo. Point out the Hustoday-style
   four-tab shell: Schedule and Notes are the same empty placeholder, and the
   working app lives under **Tools → RecordIt**.
2. **Live translation (0:30–2:00).** In **RecordIt**, tap **Record now** and
   choose **English → Chinese** (For Chinese Students, the default). Show the
   loading screen preparing the engine, model, microphone and pipeline; accept
   the consent gate; speak a short sentence and show the live transcript plus
   the translated lane.
3. **Controls and settings (2:00–3:30).** Pause and stop the session. Open
   **RecordIt → Settings** and show the two independent pipeline groups,
   **Voice → Transcription** and **Translation + Study Pack**, the masked API
   key, and **Test connection**. Explain that transcription and translation use
   separate credentials, and that each group has Local and API modes (on the
   web, translation must use API).
4. **Study pack (3:30–5:00).** Open **Demo & diagnostics** from the RecordIt hub,
   replay the fixture lecture and open its study pack, or show the same pack
   from **Saved**. State honestly that live pack generation is pending: a real
   recording stops cleanly but does not produce a study pack yet.

## In scope (what ships)

- The Expo web demo served by the distroless container (web + proxy, port 8080),
  with a supported native Android/iOS development build.
- Hustoday-style shell: Schedule, Notes, Tools, Me; RecordIt under Tools with
  Record now, Saved and Settings.
- Language-pair selection: Chinese → English, Chinese → Spanish, English →
  Chinese (default).
- Loading screen with engine/model/mic/warm-up steps, progress, a dismissible
  device warning, a hard preparation timeout and an `Error-<description>`
  bounce back to pair selection.
- Consent gate before any microphone or transcript processing.
- Live session with pause/resume and stop, plus visible elapsed time and error
  states.
- Local mode: in-browser Whisper (Transformers.js) with the engine and both
  models vendored at the app origin, a model selector in Settings, 16 kHz
  capture, a silence gate, repetition collapse, a Simplified-Chinese prompt, an
  English prompt, ORT proxy worker, and a WebGPU probe that falls back to WASM.
- Instant session start: the microphone is pre-acquired and the pipeline warmed
  on the loading screen.
- Cloud AI: translation and study-pack calls through the companion proxy to an
  OpenAI-compatible provider, with the four provider presets.
- Server ASR on `/v1/transcribe` with its own OpenAI credentials (key, base URL,
  transcription model and admin token) set in Voice → Transcription → API,
  independent of the chat provider.
- Admin-token-protected settings mutations; public GET status.
- Demo replay, `LecturePack JSON v1`, citations and the local extractive
  fallback (visible through demo replay).
- Offline fixture replay with a persistent DEMO badge and no microphone, ASR or
  network.

## Out of scope (CUT)

- Hustoday code integration. The visual shell is a reference; no Hustoday code
  is imported or wired.
- Simultaneous English and Spanish lanes. One target lane is shown at a time;
  the other language is reached only by selecting a different pair.
- Any on-device LLM dependency. Cloud mode uses the provider; Local mode uses
  in-browser Whisper and the local extractive study-pack provider.
- Cross-session memory or a persistent learner profile. Each session is
  independent.
- User accounts, cloud sync, and multi-device history.
- Native-only processing as the only path. Web is the primary demo; native is
  supported but not required.
- Speaker diarization, transcript editing, and an iPad-specific layout.

## Processing policy

| Stage | Where it runs | Behavior | Fallback |
| --- | --- | --- | --- |
| Audio capture | User's device | Web: `getUserMedia` + `MediaRecorder`, PCM through an `AudioContext` forced to 16 kHz. Native: `expo-audio` `AudioStream` with WAV parts. | HTTPS-or-localhost requirement on web; typed recorder errors on native. |
| ASR | User's device, or proxy when Voice → Transcription is API | Local: in-browser Whisper with vendored engine/models (native: Apple Speech / sherpa-onnx). API: server Whisper via `/v1/transcribe` with its own OpenAI credentials (key, base URL, transcription model) set in Voice → Transcription → API, independent of the chat provider. | Local Whisper; a typed error instead of a fake transcript. |
| Translation | Native on-device, or proxy when Translation + Study Pack is API | Local: ML Kit on native; on the web it is native-only, so the Settings copy directs the user to API. API: companion proxy calls the OpenAI-compatible chat provider. | Declared lane remains visible; a failed cloud call surfaces a typed error rather than silently switching. |
| Study pack | Local extractive on device, or proxy when Translation + Study Pack is API (pipeline shipped, live wiring pending) | Local: extractive provider. API: proxy and provider chat. Both implement `LecturePack JSON v1`; demo replay generates a valid pack today. A real recording does **not** generate one yet. | Demo replay pack; no live-session pack is claimed. |
| Export | User's device | A validated pack serializes deterministically and is shared as a JSON file. | Export failure is a typed error; the pack stays on device. |

Additional rules:

- Local mode never uploads audio. Cloud mode uploads only when Voice →
  Transcription is set to API, using its own separate OpenAI transcription key.
- Provider keys exist only in the server process or the browser settings store;
  the app never receives a key from the proxy.
- Consent scopes gate the processing paths. A missing scope blocks that path
  rather than silently enabling it.

## Security and settings

- **Admin token.** Settings mutations require the admin token: `SETTINGS_TOKEN`
  when set, otherwise an 8-character token generated at startup and printed
  **once** in the podman logs. Enter it in **Settings → Translation + Study
  Pack → API → Admin token**; it is stored in this tab's `sessionStorage` and
  sent as `x-settings-token`.
- **Public status, locked writes.** `GET /v1/settings` is public and returns only
  the status projection. `POST` and `DELETE` return **401** with
  `settings_locked` without a valid token.
- **Key storage.** The proxy keeps the provider key in memory, so a restart
  clears it. The optional **Remember on this device** switch mirrors the key to
  this browser's `localStorage`; leave it off to keep the key in memory for the
  current tab only.
- **Tunnel warning.** Use `localhost` or an HTTPS tunnel for the demo, and never
  expose the proxy publicly as an open key endpoint. The admin token protects key
  changes, but treat the proxy host as part of the processing boundary.

## Hardware and device notes

- **Demo devices.** Use a PC for Local mode; it transcribes comfortably. For a
  phone demo, open the container through an HTTPS tunnel with **Cloud AI**, since
  phone browsers — especially iPhone/Safari — are much slower at local compute.
- Local transcription speed and quality depend on the device and the chosen
  model: Accurate (`whisper-small`, ~250 MB) is best on a desktop, Balanced
  (`whisper-base`, ~50 MB) or Cloud AI is safer on a phone.
- The browser demo needs HTTPS or localhost for the microphone. A phone on plain
  LAN HTTP loads the UI but never gets a mic prompt.

### Release gates

| Gate | Platform | Pass condition | Current state |
| --- | --- | --- | --- |
| Web demo | Brave (Chromium) on Linux desktop, localhost | Local Whisper, microphone, loading/start/pause/stop, Cloud proxy stub all work | Tested |
| Web breadth | Chrome, Edge, Firefox, Safari, mobile browsers | Same flow as the web demo | **Not tested** — do not claim support |
| Native Android | Android development build | Install, capture, ASR, pause/resume/stop | Supported, not demo-gated in this doc |
| Native iOS | iOS development build | Install, capture, ASR, pause/resume/stop | Supported, not demo-gated in this doc |

Browser support detail, including the exact tested surface and the checklist to
promote another browser, is in [`docs/browsers.md`](../docs/browsers.md).

## Decisions

- Expo SDK 58 with Expo Router, strict TypeScript, and Jest.
- Web is the primary demo, served by the distroless container; native
  development builds are supported but not the demo path.
- `LecturePack JSON v1` is the export seam. A future Hustoday integration can
  consume the pack without changing the capture pipeline.
- A small local Node proxy is the only holder of provider keys.
- Local transcription is the privacy-preserving default; Cloud AI is the
  recommended path on low-end hardware and for phone demos.

## Success criteria

- The web demo records from the browser microphone over HTTPS or localhost,
  completes the loading screen, starts the live session instantly, and pauses,
  resumes and stops cleanly on the tested browser.
- Local mode transcribes in the browser with the vendored engine and model, with
  no CDN fetch, no key and no audio upload.
- Cloud AI reaches the companion proxy; after **Test connection** passes with a
  configured provider, translation rows show a live lane. Real-provider
  translation validation is pending until a valid key is used, and a failed
  call reports a clear typed error instead of silently switching lanes.
- Settings changes are locked without the admin token; GET status stays public
  and never returns the key.
- Demo replay produces a schema-valid `LecturePack JSON v1` with no network and
  no microphone, and the UI marks it as demo.
- The study-pack gap is stated honestly: live recordings do not generate a pack
  yet, and "Saved" only shows a demo-replay pack.
- Quality and latency follow the device and model. A PC with Accurate is fast;
  phones, especially iPhone/Safari, are slower and should use Balanced or Cloud
  AI.

## Risks and open items

- **Live study-pack wiring.** The endpoint, `LecturePack JSON v1`, citations and
  the local extractive fallback exist, but a real recording does not generate a
  pack. Only demo replay produces one today; connecting the live pipeline and
  validating it is still open.
- **Real translation key validation.** Translation is wired end to end, but the
  demo has only exercised stub mode, which labels rows **Mock**. No valid
  provider key has been used to validate live translation, so real-provider
  behavior remains unverified.
- **Browser support breadth.** Only Brave (Chromium) on Linux desktop has been
  tested. Chrome, Edge, Firefox, Safari and mobile browsers are untested; do not
  claim support until the checklist in `docs/browsers.md` passes.
- **Phone local performance.** In-browser Whisper is slow and memory-hungry on
  phones, especially iPhone/Safari. Phone demos should use Cloud AI rather than
  Local mode.
- **Hugging Face-blocked clean build.** Vendoring the web Whisper engine and
  models fetches them from Hugging Face. On a network where `huggingface.co` is
  blocked, a clean build needs `HF_ENDPOINT=https://hf-mirror.com` (or a
  pre-populated vendor directory).
- **Admin token and proxy exposure.** The admin token protects settings
  mutations, but the proxy still holds provider keys in memory. Do not expose it
  publicly as an open key endpoint; use localhost or an HTTPS tunnel, and restart
  the proxy if the token or a key may have leaked.

## User flow

The end-to-end flow, including the loading and error branches, is in
[`user-flow.md`](./user-flow.md). Browser support is in
[`docs/browsers.md`](../docs/browsers.md).
