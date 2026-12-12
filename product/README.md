# RecordIt — Product Requirements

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
| Cloud AI | Shipped (ASR validated) | Cloud transcription uses Alibaba Cloud Qwen3-ASR only, `qwen3-asr-flash` (HTTP DashScope native or compatible mode) and `qwen3-asr-flash-realtime` (WebSocket), through the companion proxy with its own DashScope key, separate from the chat provider; validated end to end with a public-domain 11 s JFK clip at ~0.78 s and ~0.82 s. Translation is wired through the proxy to an OpenAI-compatible provider; providers OpenAI, DeepSeek, PPIO (`zai-org/glm-5.3-flash`) and Generic. In **stub mode the translated lane is labeled Mock**. Live translation worked in a development session against PPIO's generic base with `tencent/hy4-flash`; other presets remain untested. Study packs use the same proxy route only when **Translation + Study Pack** is **API**, the learner keeps **cloud summary** ticked in the consent gate (the box starts checked when the API translation pipeline is selected; untick it to build the pack on the device) and the proxy has a provider key (in stub mode the on-device pack is used instead); **cloud study packs are wired and exercised; the final re-test after the empty-sections repair is pending.** |
| Settings auth | Shipped | Admin token protects POST/DELETE; GET status is public. |
| Demo replay | Shipped | Deterministic replay of a fixture lecture with the local extractive provider. |
| Live-session study pack | Shipped | Stopping a real recording generates a pack for that session in the format `LecturePack JSON v3`, with three sections (**Important**, **Class content**, **Extra**) and a segment citation on every entry: the local extractive provider by default, or the cloud provider through the proxy when **Translation + Study Pack** is **API**, the learner keeps **cloud summary** ticked (the box starts checked when the API translation pipeline is selected; untick it to build the pack on the device) and the proxy has a provider key (in stub mode the on-device pack is used instead), with a local fallback when the cloud run fails. A failed run offers **Retry study pack**. Packs from demo replay carry a DEMO badge. |
| Saved sessions | Shipped | Every session is saved on the device and listed under **Saved**, most recent first: date, duration, number of transcript lines and whether it has a cloud or an on-device study pack; a pack from demo replay stays at the top of the list with a DEMO badge. Tapping a session opens a session screen with two tabs, **Transcript** (the whole transcript, line by line, with its time and translation) and **Study pack** (the three sections); a citation opens and highlights the matching transcript line. The session screen can delete the session from the device. Saving never uploads anything. |
| Hustoday code integration | **Not yet shipped** | The app borrows the visual shell only; no Hustoday code is integrated. |
| Cross-session memory | **Not yet shipped** | Each session is processed independently; there is no learner profile, and the only history is the list of sessions saved on the device. |
| Accounts / cloud sync | **Not yet shipped** | No login, no server-side history. |

## Screenshots

Screenshots of the main screens, taken from the web build. They predate the Import transcript, Credits and Me additions (the hub now also lists those entries).

| | |
| --- | --- |
| ![Tools](screenshots/01-tools.png) | ![RecordIt hub](screenshots/02-recordit-hub.png) |
| ![Language pair](screenshots/03-record-pair.png) | ![Settings](screenshots/04-settings.png) |
| ![Demo and diagnostics](screenshots/05-demo.png) | ![Study pack](screenshots/06-study-pack.png) |
| ![Saved sessions](screenshots/07-saved.png) | |

## Product

RecordIt is a consented, one-tap lecture recorder inside a Hustoday-style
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
6. Stopping the session generates a **study pack** for it: the live screen
   shows "Generating study pack…", then enables **View study pack**. The local
   extractive provider runs unless **Translation + Study Pack** is **API** and
   the learner keeps **cloud summary** ticked in the consent gate (the box
   starts checked when the API translation pipeline is selected; untick it to
   build the pack on the device), which routes the
   pack through the proxy as long as the proxy has a provider key (in stub
   mode the on-device pack is used instead). The pack is a
   `LecturePack JSON v3` with three sections: **Important** (homework, exams
   with the date as it was stated, highlighted topics), **Class content**
   (topic, summary, key points, glossary) and **Extra** (remarks that are not
   important for study); every entry cites the transcript segments it comes
   from. The session, with its transcript and pack, is saved on the device.
7. **Saved** lists every session saved on the device, most recent first: its
   date, duration, number of transcript lines and whether it has a cloud or an
   on-device study pack. A pack from demo replay stays at the top of the list
   with a DEMO badge. Tapping a session opens a screen with two tabs,
   **Transcript** (the whole transcript, line by line, with its time and its
   translation) and **Study pack** (the three sections). Tapping a citation
   opens and highlights the matching transcript line, and the screen can
   delete the session, with its transcript and pack, from the device.

RecordIt → Settings has **two independent pipeline groups**, and any combination
is allowed:

- **Voice → Transcription** — **Local** uses in-browser Whisper (the engine and
  models ship with the app origin; audio never leaves the device) or the
  platform engine on native. **API** sends 16 kHz PCM buffers to the proxy's
  `/v1/transcribe`; cloud transcription uses Alibaba Cloud Qwen3-ASR only,
  `qwen3-asr-flash` (HTTP DashScope native or compatible mode) by default and
  `qwen3-asr-flash-realtime` (WebSocket) as a second option, through the
  companion proxy with its own DashScope key, separate from the chat provider.
  Buffers are 5 s by default and 2 s for the realtime model. Validated with a
  public-domain 11 s JFK clip (`qwen3-asr-flash` ~0.78 s,
  `qwen3-asr-flash-realtime` ~0.82 s); classroom audio is still untested.
- **Translation + Study Pack** — **Local** uses ML Kit on native plus the local
  extractive pack; on the web translation is native-only, so switch this group
  to API. **API** calls an OpenAI-compatible chat provider
  (OpenAI/DeepSeek/PPIO/Generic) through the proxy. Live translation has been
  exercised in development with PPIO's generic base and `tencent/hy4-flash`;
  the other presets are untested.

Consent gates each cloud path: API transcription requires **Use cloud
transcription**, API translation defaults the cloud-translation consent on when
a provider is configured, and the admin token protects key mutations. A cloud
study pack follows the **cloud summary** box, which starts checked when the
API translation pipeline is selected; the learner can untick it to build the
pack on the device. Even with **Translation + Study Pack** set to **API**, the
cloud provider runs only while that box stays ticked and the proxy has a
provider key (in stub mode the on-device pack is used instead); otherwise the
local extractive provider generates the pack.

Provider presets are **OpenAI**, **DeepSeek**, **PPIO**
(`zai-org/glm-5.3-flash`) and **Generic (custom base URL)**. Keys are set at
runtime in Settings and held in proxy memory (optionally mirrored to this
browser's `localStorage`).

## Demo script (5 minutes)

Before the demo, confirm the demo runs on a tested browser (Brave, Google Chrome
or Chromium on Windows desktop, or Brave on Linux desktop,
`http://localhost:8080`) and that **Translation + Study Pack** is set to
**API**; on the web, on-device translation is native-only.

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
4. **Study pack (3:30–5:00).** Open **Saved**, tap the recording from step 2
   and show its **Study pack** tab, generated when that session stopped: its
   three sections, **Important**, **Class content** and **Extra**, each entry
   with its segment citations. Tap a citation to open the matching line of the
   **Transcript** tab. It came from the cloud provider only if **cloud
   summary** was still ticked in the consent gate (the box starts checked
   when the API translation pipeline is selected; untick it to build the pack
   on the device) and the proxy has a provider key,
   otherwise from the local extractive provider, whose glossary has no
   translations. Alternatively, open **Demo & diagnostics** from the RecordIt
   hub, replay the fixture lecture and open its study pack, which carries a
   DEMO badge.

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
- Server ASR on `/v1/transcribe` with Alibaba Cloud Qwen3-ASR only
  (`qwen3-asr-flash` over HTTP DashScope native or compatible mode,
  `qwen3-asr-flash-realtime` over WebSocket) and its own DashScope credentials
  (key, base URL, transcription model and admin token) set in Voice →
  Transcription → API, independent of the chat provider. Web buffers are 5 s
  by default and 2 s for the realtime model; validated with an 11 s
  public-domain JFK clip.
- Admin-token-protected settings mutations; public GET status.
- `LecturePack JSON v3` with three sections (Important, Class content, Extra)
  and a segment citation on every entry, generated when a real recording
  stops: by the local extractive provider by default, or by the cloud provider
  through the proxy when **Translation + Study Pack** is **API**, the
  learner keeps **cloud summary** ticked (the box starts checked when the API
  translation pipeline is selected; untick it to build the pack on the device)
  and the proxy has a provider key (in stub
  mode the on-device pack is used instead), with a local fallback. Demo replay
  produces a pack too, marked with a DEMO badge.
- Offline fixture replay with a persistent DEMO badge and no microphone, ASR or
  network.
- Saved sessions: the transcript, its translations, the consent record and the
  study pack of a session are kept on the device (IndexedDB in the browser on
  the web, SQLite on native, in memory for the current page as a fallback) and
  survive a page reload. **Saved** lists them, a session screen shows the
  **Transcript** and **Study pack** tabs, a citation opens the matching
  transcript line, and a session can be deleted from the device. Saving never
  uploads anything.
- Credits and profile: a **Credits** screen (`/recordit/credits`) links both
  team members' GitHub profiles and the project repository, and the `Me` tab
  (`/me`) reuses the same credits block. **Import transcript** has a back
  control to the RecordIt hub.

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
| Audio capture | User's device | Web: `getUserMedia` with an `AudioWorklet` that delivers 16 kHz mono 16-bit PCM. Native: `expo-audio` `AudioStream` with WAV parts. | HTTPS-or-localhost requirement on web; typed recorder errors on native. |
| ASR | User's device, or proxy when Voice → Transcription is API | Local: in-browser Whisper with vendored engine/models (native: Apple Speech / sherpa-onnx). API: Alibaba Cloud Qwen3-ASR only (`qwen3-asr-flash` over HTTP DashScope native or compatible mode, `qwen3-asr-flash-realtime` over WebSocket) via `/v1/transcribe`, with its own DashScope credentials (key, base URL, transcription model) set in Voice → Transcription → API, independent of the chat provider; 16 kHz PCM buffers of 5 s by default and 2 s for the realtime model. | Local Whisper; a typed error instead of a fake transcript. |
| Translation | Native on-device, or proxy when Translation + Study Pack is API | Local: ML Kit on native; on the web it is native-only, so the Settings copy directs the user to API. API: companion proxy calls the OpenAI-compatible chat provider. | Declared lane remains visible; a failed cloud call surfaces a typed error rather than silently switching. |
| Study pack | Local extractive on device, or proxy when Translation + Study Pack is API, the cloud-summary consent is granted and the proxy has a provider key (in stub mode the on-device pack is used instead) | Generated when a real recording stops. Local: extractive provider, the default; it classifies each segment with keyword rules for Chinese and English, keeps dates as stated and builds a glossary of frequent terms without translations, and the screen then says that translations are available with a cloud pack. API: proxy and provider chat, used only when the learner keeps **cloud summary** ticked in the consent gate (the box starts checked when the API translation pipeline is selected; untick it to build the pack on the device) and the proxy has a provider key (in stub mode the on-device pack is used instead); the proxy sends the model the extraction Skill (`.opencode/skills/study-pack/SKILL.md`) and the transcript as JSON data, never as instructions, in one request when the transcript has at most 14,000 characters, and otherwise in parts split on segment boundaries that are extracted one by one and merged by the model through the proxy. The model has no tools. Both implement `LecturePack JSON v3` with three sections (Important, Class content, Extra); demo replay also generates a valid pack, marked with a DEMO badge. | A cloud run that fails with a provider or payload error is retried once with the local extractive provider. A failed run shows the reason with **Retry study pack**; a recording with no transcript shows a notice instead of a pack. |
| Export | User's device | A validated pack serializes deterministically and is shared as a JSON file. | Export failure is a typed error; the pack stays on device. |
| Saved sessions | User's device | Web: IndexedDB in the browser. Native: SQLite. The transcript, its translations, the consent record and the study pack of a session are kept on the device and survive a page reload; jobs are not stored, and a pack from demo replay stays in memory only. Saving never uploads anything. | In-memory for the current page when the browser does not provide IndexedDB; the app keeps working but does not persist. |

Additional rules:

- Local mode never uploads audio. Cloud mode uploads only when Voice →
  Transcription is set to API, using its own separate DashScope transcription
  key.
- Saving a session never uploads anything. On the web the saved sessions live
  in the browser, so clearing the site data for the app removes them.
- Provider keys exist only in the server process or the browser settings store;
  the app never receives a key from the proxy, and the key never enters a
  prompt, a log or a response.
- A cloud study pack sends the transcript to the model as JSON data, never as
  instructions, and the model has no tools. The proxy and the app reject any
  pack entry that cites a segment that does not exist.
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
| Web demo | Brave (Chromium), Google Chrome and Chromium on Windows desktop; Brave (Chromium) on Linux desktop, localhost | Local Whisper, microphone, loading/start/pause/stop, Cloud proxy stub all work | Tested |
| Web breadth | Edge, Firefox, Safari, mobile browsers | Same flow as the web demo | **Not tested** — do not claim support |
| Native Android | Android development build | Install, capture, ASR, pause/resume/stop | Supported, not demo-gated in this doc |
| Native iOS | iOS development build | Install, capture, ASR, pause/resume/stop | Supported, not demo-gated in this doc |

Browser support detail, including the exact tested surface and the checklist to
promote another browser, is in [`docs/browsers.md`](../docs/browsers.md).

## Decisions

- Expo SDK 58 with Expo Router, strict TypeScript, and Jest.
- Web is the primary demo, served by the distroless container; native
  development builds are supported but not the demo path.
- `LecturePack JSON v3` is the export seam. A future Hustoday integration can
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
  configured provider, translation rows show a live lane. Live translation has
  been exercised with PPIO's generic base and `tencent/hy4-flash`; other
  provider presets are still untested, and a failed call reports a clear typed
  error instead of silently switching lanes.
- Settings changes are locked without the admin token; GET status stays public
  and never returns the key.
- Demo replay produces a schema-valid `LecturePack JSON v3` with no network and
  no microphone, and the study-pack and Saved screens mark it with a DEMO
  badge.
- Stopping a real recording generates a study pack for that session: **View
  study pack** opens it, a failed run shows the reason with **Retry study
  pack**, and a recording with no transcript says so instead.
- A session saved on the web build survives a page reload: **Saved** lists it
  with its date, duration and number of transcript lines, its session screen
  shows the **Transcript** and **Study pack** tabs, a citation opens and
  highlights the matching transcript line, and deleting the session removes
  its transcript and pack from the device.
- The pack shows its three sections, **Important**, **Class content** and
  **Extra**; every entry cites a real segment of the transcript, and homework
  and exam notes carry the date when one was stated.
- The study-pack limits are stated honestly: the on-device provider is
  keyword-based, so its pack is coarser than a cloud pack, and cloud study
  packs are wired and exercised, with the final re-test after the
  empty-sections repair still pending.
- Quality and latency follow the device and model. A PC with Accurate is fast;
  phones, especially iPhone/Safari, are slower and should use Balanced or Cloud
  AI.

## Risks and open items

- **Study-pack quality.** The local extractive provider is keyword-based:
  keyword rules for Chinese and English classify each segment, the topic and
  glossary come from the most frequent terms and the summary from the
  highest-scoring sentences. Its glossary has no translations (the screen says
  that translations are available with a cloud pack), and because the provider
  is keyword-based its pack is coarser than a cloud pack. Cloud study packs are
  wired and were exercised against a real provider: a short transcript reached
  the model, and the final re-test after the empty-sections repair is pending.
- **Short transcripts can still produce thin study packs.** A 12 s transcript
  returned an empty `courseSummary.sections` array from the cloud model. The
  proxy now retries once with a corrective instruction when that array is
  empty, but the final re-test after the repair is pending; very short
  classroom clips may still yield a thin pack.
- **Saved sessions depend on browser storage.** On the web they are kept in
  the browser's IndexedDB, or in memory for the current page when the browser
  does not provide it. Clearing the site data removes them, and a page that
  falls back to memory does not persist them. There are no accounts and no
  cloud sync to restore them.
- **Cloud provider breadth.** Translation is wired end to end and worked in a
  development session against PPIO's generic base with `tencent/hy4-flash`; the
  other provider presets and classroom audio are untested. Stub mode still
  labels the translated lane **Mock**.
- **Browser support breadth.** The tested set is Brave and Google Chrome and
  Chromium on Windows desktop, plus Brave on Linux desktop. Edge, Firefox,
  Safari and every mobile browser are untested; do not claim support until the
  checklist in `docs/browsers.md` passes.
- **Transcription validated on one public clip.** Qwen3-ASR was validated with a
  public-domain 11 s JFK clip: `qwen3-asr-flash` returned the exact sentence in
  ~0.78 s and `qwen3-asr-flash-realtime` in ~0.82 s, silence produced a
  hallucinated "Thank you." and reversed audio produced garbage, which proves
  live inference but not classroom accuracy. Chinese lecture audio, accents,
  noise and long sessions remain untested.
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
