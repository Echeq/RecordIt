# RecordIt — Implementation Notes

This document maps the implemented codebase: where each concern lives, how data
moves through it, how to run it, and how to verify the live path on hardware.

Browser support is documented in [`docs/browsers.md`](../docs/browsers.md):
Brave (Chromium), Google Chrome and Chromium on Windows desktop, and Brave
(Chromium) on Linux desktop, are tested; every other browser is untested until
it passes the promotion checklist.

## Architecture map

| Path | Owns |
| --- | --- |
| `src/app/` | Expo Router routes. `index.tsx` is the Schedule tab (`/`), `notes.tsx` is the blank Notes feed (`/notes`), `tools.tsx` is the Tools catalog (`/tools`), `me.tsx` is the Me tab (`/me`), `recordit/index.tsx` is the RecordIt hub, `recordit/record.tsx` selects a language pair, `recordit/settings.tsx` chooses the independent ASR and translation pipeline modes, `recordit/saved.tsx` lists the sessions saved on the device, `recordit/session.tsx` shows one saved session with its Transcript and Study pack tabs, `(session)/live.tsx` holds the consent gate and live session, `(session)/study.tsx` is the study pack, and `demo.tsx` is the fixture replay reachable from RecordIt. The two `_layout.tsx` files define the root and session stacks. |
| `src/ui/` | Hustoday-style design system: light-theme tokens for color, spacing, radii, typography, and shadow, plus presentation-only components such as `Screen`, `Card`, `ListRow`, `PrimaryButton`, `SegmentedTabs`, `BottomTabBar`, and `Badge`. It holds no business logic, navigation, storage, or network calls. |
| `src/domain/` | Persistence- and transport-agnostic models: session, segment, consent, translation, job, and study-pack types; typed errors; the `LecturePack JSON v2` module `lecturepack-v2.ts` (schema, `validateLecturePackV2`, which rejects any entry that cites a segment id outside the input, and `serializeLecturePackV2`, which writes the export in a fixed key order); repository interfaces; SQLite and in-memory implementations; and append-only migrations. |
| `src/domain/browser/` | Persistent repositories for the web build: the in-memory repositories mirrored into a key/value store over IndexedDB (`persistent-store.ts`, which falls back to an in-memory store when the browser does not provide IndexedDB). `persistent-repositories.ts` writes a snapshot through after every mutation and re-inserts it on the next page load, so the transcript, translations, consent record and study pack of a session survive a reload. Jobs are not persisted. |
| `src/features/recorder/` | Recorder state machine, recorder service, crash journal and launch reconciliation, the `expo-audio` adapter built on `AudioStream` for native, and the browser adapter built on `navigator.mediaDevices.getUserMedia`, whose shared stream an AudioWorklet taps as 16 kHz mono PCM for transcription: real int16 PCM plus a WAV file per part on native, and a `blob:` object URL for playback on web. Background recording, pause/resume part rotation, and `onRecordingFileChanged` keep `Session.audioPath` current. |
| `src/features/asr/` | Runtime ASR adapters and selection: Apple on-device for iOS 26, `expo-speech-recognition` for iOS 18-25 with 45-55 s restarts, sherpa-onnx for Android, the in-browser `webWhisper` adapter (Transformers.js: AudioWorklet PCM → 16 kHz `AudioContext` with a decimation fallback → serial q8 inference over 5 s segments, RMS silence gate, `collapseRepeats`, `no_repeat_ngram_size: 3`, Simplified-Chinese `initial_prompt`, ORT `proxy: true` with `numThreads` 1 unless cross-origin isolated, and an async WebGPU adapter probe that retries on a fresh-module WASM import), the browser `SpeechRecognition` / `webkitSpeechRecognition` adapter, the web server-ASR adapter that posts 16 kHz PCM buffers to `/v1/transcribe` (Qwen3-ASR; 5 s buffers, 2 s for `qwen3-asr-flash-realtime`), a mock adapter, the pure selector, and finalization plus text stitching. |
| `src/features/translation/` | ML Kit on-device engine, cloud engine through the proxy, mock engine, the pure engine-selection policy, and the coordinator that persists lane-tagged translations. |
| `src/features/study-pack/` | Transcript chunker (one chunk up to 14,000 characters, longer transcripts split on segment boundaries), the on-device `local-extractive.ts` provider (`LocalExtractiveProvider`), the cloud provider (one `POST /v1/study-pack` call per chunk, merged through `POST /v1/study-pack/merge`), the deterministic merge in `merge.ts` (`mergePacks`), the shared in-memory chunk store, the resumable idempotent job runner, and the debug command in `cli.ts` (`npm run pack:extract`). The cloud extraction instructions are the Skill file `.opencode/skills/study-pack/SKILL.md`, which the proxy sends to the model. |
| `src/features/session-ui/` | Live-session view model and components: consent gate, recording indicator, dual lane, language toggle, and degraded banner. Its hook persists finalized segments and generates the study pack on stop through a port (`study-pack-port.ts`). `browser-repositories.ts` hands out the one repository set a browser page shares. |
| `src/features/study-pack-ui/` | Study-pack screen and cards, citation links, job state, pack registry, and the JSON export port. `saved-sessions.ts` reads the saved sessions from the repositories for the **Saved** list, `saved-repositories.ts` opens the repository set that holds them (the shared browser set on the web, SQLite on native, or `null` for an empty state), and the `SavedTranscript` component renders the transcript with its time and translation. |
| `src/features/demo/` | Fixture lecture, preflight checks, failure-state previews, and the deterministic replay pipeline. |
| `src/features/recordit/` | RecordIt classroom sections: language pair options (Chinese → Spanish, Chinese → English, English → Chinese) with audience grouping, lookup and narrowing helpers, plus the persisted settings store that records the independent ASR (`asrMode`) and translation (`translationMode`) pipeline modes. |
| `src/server/` | Local Node proxy that holds provider keys, serves `/health`, `/v1/translate`, and `/v1/study-pack`, and validates every pack. |
| `src/bingyan/` | Untouched scaffold for a future Bingyan Open Platform integration. The MVP does not import it. |
| `src/constants/`, `src/env.ts`, `src/config.ts`, `src/index.ts` | Product constants, client environment parsing, configuration for the untouched Bingyan client, and the scaffold entry point. |

The web ASR path vendors two multilingual Whisper models: `Xenova/whisper-base`
(Balanced, ~50 MB q8, 74M parameters) and `Xenova/whisper-small` (Accurate,
~250 MB q8, 244M parameters). `src/features/recordit/ai-settings.ts` stores the
device-scoped `LocalModelChoice` under `recordit-local-model`, `vendoredModelId`
maps it to the model id, and `webWhisperOptions` in
`src/features/session-ui/default-deps.ts` passes it to the `webWhisper` adapter.
The choice applies to the next recording and is never sent to the proxy; see
[`docs/local-models.md`](../docs/local-models.md) for the trade-offs.

## Navigation shell

The bottom bar has four tabs. RecordIt, saved-session, live, study pack and
demo are pushed above the bar and keep their own back controls.

| Route | Screen | Opened from |
| --- | --- | --- |
| `/` | Schedule | Tab bar |
| `/notes` | Blank Notes feed placeholder | Tab bar |
| `/tools` | Tools app catalog | Tab bar |
| `/me` | Me profile and settings | Tab bar |
| `/recordit` | RecordIt hub | Tools > RecordIt |
| `/recordit/record` | Pair selection in two sections, Chinese students (`en-zh`, default) and foreign students (`zh-en`, `zh-es`) | RecordIt > Record now |
| `/recordit/settings` | Two pipeline groups: Voice → Transcription and Translation + Study Pack | RecordIt > Settings |
| `/recordit/saved` | Saved sessions, most recent first: date, duration, transcript-line count and cloud or on-device pack; or an empty state | RecordIt > Saved |
| `/recordit/session` | One saved session with two tabs: **Transcript** (the whole transcript with its time and translation) and **Study pack** (the three sections); a citation opens and highlights the matching transcript line; the session can be deleted | Saved > a saved session |
| `/live` | Consent gate and live session | Schedule > Record a lecture, or Start recording |
| `/study` | Study pack | Saved > a saved session > Study pack tab, or View study pack on the live screen after stop |
| `/demo` | Demo replay and diagnostics | RecordIt > Demo & diagnostics |

Only RecordIt is interactive in the Tools catalog; every other app row is
visually muted and exposes a disabled accessibility state.

### Pipeline settings

RecordIt > Settings stores two independent choices in
`src/features/recordit/settings.ts`, plus a derived legacy `processingMode`:

- `asrMode`: `local` (default) transcribes on-device — in-browser Whisper on
  the web, the platform ASR engine on native. `api` posts short segments to the
  companion proxy's `/v1/transcribe` (web only; cloud transcription, Qwen3-ASR
  by default).
- `translationMode`: `local` (default) requests on-device ML Kit plus the local
  extractive pack; `api` routes translation and study packs through the proxy's
  provider chat endpoint, the pack only with the `summary_cloud` scope granted.

`processingMode` stays for older readers: it is `cloud` only when **both** modes
are `api`, otherwise `on_device`. Any combination (local+API, API+local,
local+local, API+API) is valid.

The settings store writes `recordit-settings.json` to the document directory and
falls back to an in-memory value when `expo-file-system` is unavailable, so the
screens stay usable in Jest and on a read-only device.

On the web, `selectWebAsrMode(asrMode, provider, env)` in
`src/features/session-ui/default-deps.ts` maps `local` to the in-browser
`webWhisper` adapter and `api` to the server transcription path; an explicit
`EXPO_PUBLIC_WEB_ASR` value (`whisper`, `server` or `browser`) still overrides
the mapping, and the `provider` argument is kept for older callers. The live
deps set `cloudTranscription` from `asrMode === "api"`, so the consent gate
requires the `transcription_cloud` scope before recording. `selectTranslationMode`
maps `api` to `cloud` and `local` to `on_device_only`; on the web ML Kit is
absent, so local translation reports its degraded status and Settings tells the
user to switch the translation group to API.

## Data flow

1. The consent gate records the granted scopes before recording starts.
2. The recorder opens an `expo-audio` `AudioStream` at 16 kHz mono, consumes
   real int16 PCM, and writes it to a WAV file. Pause finalizes the current part;
   resume starts `<stem>-partN.wav`, and the service patches `Session.audioPath`
   to the part being written.
3. The ASR adapter finalizes Chinese segments; iOS 18-25 restarts the recognizer
   in the 45-55 s window and stitches the tail across the boundary.
4. Finalized segments are persisted to SQLite through the segment repository.
5. The translation policy chooses on-device ML Kit or the cloud proxy for each
   finalized segment, and the coordinator persists a lane-tagged translation.
6. On stop, the study-pack job chunks the transcript (one chunk when it has
   at most 14,000 characters; a longer transcript is split on segment
   boundaries), extracts a `LecturePack JSON v2` pack from every chunk with
   the cloud provider or the local extractive provider, merges the chunk
   packs (`mergePacks` in `src/features/study-pack/merge.ts`, or the proxy's
   `POST /v1/study-pack/merge` when the cloud provider is in charge),
   validates the result, and saves the pack. The cloud provider is chosen
   only when `translationMode` is `api` and the learner granted the
   `summary_cloud` scope (the **cloud summary** checkbox in the consent gate,
   which starts checked when the API translation pipeline is selected; the
   learner can untick it to build the pack on the device),
   and only when the proxy has a provider key (in stub mode the on-device
   pack is used instead); every other case runs the local extractive
   provider, which also takes over when a cloud run fails with a provider or
   payload error.
7. The validated `LecturePack JSON v2` is rendered with citations and exported
   as a JSON file through the share sheet.

Repositories have three implementations: SQLite for the native app,
in-memory for tests and the demo replay, and the persistent browser set in
`src/domain/browser/` for the web build. All satisfy the same interfaces, so
the pipeline above is identical in every mode.

On the web build the pipeline swaps only its edges: the recorder port acquires
the shared microphone stream with `navigator.mediaDevices.getUserMedia`, and
the cloud ASR path taps it with an AudioWorklet that delivers 16 kHz mono
16-bit PCM. ASR defaults to the
in-browser `webWhisper` adapter — an AudioWorklet taps Float32 PCM, an
`AudioContext` forced to 16 kHz delivers it directly (with a chunked decimator
as fallback for browsers that ignore the forced rate), buffers under the RMS
silence gate are dropped, and a serial queue transcribes each remaining 5 s
buffer with the q8 Whisper model, collapsing repeated phrases and prompting
Chinese sessions toward Simplified characters — with the Qwen3-ASR server path
(`POST /v1/transcribe`, 16 kHz PCM buffers) in cloud mode and the browser
`SpeechRecognition` adapter kept as an override alternative, translation calls
the same-origin proxy because a browser has no ML Kit, and the repositories
are the persistent browser set, shared by the whole page through
`src/features/session-ui/browser-repositories.ts`: there is no SQLite in the
tab, so the in-memory repositories are mirrored into IndexedDB and a session
survives a reload. Without IndexedDB the set stays in memory for the current
page. Jobs are not stored, and a pack from demo replay stays in memory only.

## Conventions

- Strict TypeScript. No implicit `any`, no `@ts-ignore`; `npm run typecheck` is
  the contract.
- Errors are typed classes with stable codes, not thrown strings.
- Native modules sit behind adapters or dynamic imports, so pure modules and
  tests never load `expo-audio`, `expo-speech-recognition`, ML Kit, sherpa-onnx,
  `expo-sqlite`, `expo-file-system`, or `expo-sharing` at import time.
- Provider keys never enter the app bundle. The app only receives
  `EXPO_PUBLIC_API_BASE_URL`; keys live in the server process.
- Identifiers, comments, and commit messages are in English.
- The domain schema is append-only. New behavior adds a migration instead of
  editing an existing one.

## Local run

From the repository root:

```sh
npm install
npm run typecheck
npm test
npm run lint
npm run export:check
npm run start
```

Start the companion proxy in a second terminal:

```sh
npm run server
npm run server:test
```

`npm run export:check` builds the web export to confirm the router shell and
pure screens bundle. `npm run server:test` runs the proxy suite only. The app
test suite runs through Jest with the React Native preset.

Mock and demo mode:

```sh
EXPO_PUBLIC_MOCK_MODE=true npm run start
```

With mock mode on, the app can replay recorded fixtures instead of calling the
API. The Demo screen also has a zero-network replay that uses the local
extractive provider by default, so the study-pack path works with no proxy and
no microphone. The demo screen keeps a DEMO badge visible for the whole run.

Development build: recording, ASR, ML Kit translation, SQLite, and sharing are
native modules and do not run in Expo Go. Use an Expo development build.
`expo prebuild` and EAS builds are run by the user on a machine with the Android
and iOS toolchains; this repository does not run them from its scripts.

## Environment variables

| Variable | Default | Scope | Purpose |
| --- | --- | --- | --- |
| `EXPO_PUBLIC_API_BASE_URL` | `http://localhost:8787` in development; empty (same origin) in the exported build | App | Base URL of the companion proxy. Embedded in the client bundle, so it must never hold a secret. |
| `EXPO_PUBLIC_MOCK_MODE` | `false` | App | Replay recorded fixtures instead of calling the API when `true`. |
| `EXPO_PUBLIC_WEB_ASR` | empty | App | Pin the web ASR backend: `whisper` (in-browser Transformers.js), `server` (proxy `/v1/transcribe`) or `browser` (Web Speech). An unknown value falls back to `asrMode`. |
| `EXPO_PUBLIC_WEB_WHISPER_MODEL` | `Xenova/whisper-base` | App | Whisper model id for the in-browser `webWhisper` adapter. |
| `EXPO_PUBLIC_TRANSFORMERS_CDN` | empty | App | Optional engine-source override for the in-browser Whisper adapter. The loader tries, in order: an explicit `cdnUrl` option, this env override (when set), the same-origin vendored engine `/vendor/transformers.min.js`, then the pinned jsDelivr and unpkg CDNs. Empty keeps the vendored engine first among the defaults. After the engine loads, the adapter pins `transformers.env` to the vendored model and WASM paths (`/vendor/models/`, `/vendor/dist/`). |
| `PORT` | `8787` | Server | HTTP listen port for the proxy. |
| `STUB_MODE` | `false` | Server | Force the deterministic offline stub provider when `true`. Without an `OPENAI_API_KEY` the stub also turns on automatically. |
| `OPENAI_API_KEY` | empty | Server only | Legacy server-environment key for live translation, study packs and the OpenAI-compatible `/v1/transcribe` fallback. The app transcription path uses the Settings ASR key (Qwen3-ASR). Never commit it and never send it to the app. |
| `OPENAI_MODEL` | `gpt-4o-mini` | Server | Chat completion model used by the live provider. |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Server | Legacy speech-to-text model for the OpenAI-compatible `/v1/transcribe` path; the Settings ASR card uses Qwen3-ASR instead. |
| `STUDY_PACK_SKILL_DIR` | empty | Server | Optional directory that contains the `study-pack` Skill folder, whose `SKILL.md` is the system instruction for a cloud study pack. When unset, the proxy loads `.opencode/skills/study-pack` from the repository or `/app/server/skills/study-pack` inside the container. |
| `BINGYAN_API_KEY` | empty | Server only, future | Reserved for a future Bingyan/Hustoday integration. The MVP does not read it. |

## Runbook

| Symptom | Likely cause | Action |
| --- | --- | --- |
| "Microphone requires HTTPS or localhost" on web | The page is served from a plain HTTP origin that is not `localhost`/`127.0.0.1`, so `window.isSecureContext` is false and the browser blocks `getUserMedia` | Open the app on `http://localhost:8080`, or put an HTTPS tunnel in front (`brew install cloudflared` on macOS, `winget install Cloudflare.cloudflared` on Windows, from Cloudflare's website on Linux or `omarchy pkg add cloudflared` on Omarchy, then `cloudflared tunnel --url http://localhost:8080`, or `ngrok http 8080`) and use the printed `https://…` URL. LAN HTTP keeps `/health` and SPA routes working but cannot record. |
| Transcript empty in a quiet room | The RMS silence gate treats buffers below `0.002` as silence and skips them, so quiet or distant speech produces no segments | Speak clearly and closer to the microphone; this is the intended behavior, not a failed load. Check the session is in Local mode and the engine loaded. |
| Phone slower than PC | Local Whisper runs on the device; phones, especially iPhone/Safari, have much less WASM/WebGPU headroom than a PC | This is expected. For phone demos set **Voice → Transcription** to API (`asrMode: api` or `EXPO_PUBLIC_WEB_ASR=server`) and **Translation + Study Pack** to API; the API paths run on the proxy and provider. On-device stays available for offline or private runs. |
| Microphone is busy | Another app or call holds the audio input; `AudioStream` can open only one microphone session | Stop the other recorder or call, return to the app, and start the session again. If the stream still fails, force-quit and relaunch; the recorder surfaces a typed error instead of pretending to record. |
| "Expo Go is not supported" on start | The client is Expo Go, which has no `expo-audio` `AudioStream` or other native modules | Use `EXPO_PUBLIC_MOCK_MODE=true npx expo start` for a UI-only demo, or install a development build with `npx expo run:android`, or `npx eas-cli build --profile development --platform ios` from Linux. A Metro reload cannot add native modules. |
| "Invalid project root: .../run:ios/android" | `npx expo run:ios/android` is not a command: the slash joins two different commands. iOS also needs macOS or EAS; Linux has no local iOS toolchain. | Run one command at a time: `npx expo run:android` on Linux, and `npx eas-cli build --profile development --platform ios` for iOS from Linux (or `npx expo run:ios` on macOS). |
| "Could not create the recordings directory" | The document directory is unavailable, read-only, or its `Directory.create` failed | Rebuild the development client, then relaunch. The session boot refuses to continue rather than recording into a missing folder. |
| Background recording needs a native rebuild | The `expo-audio` config change (`UIBackgroundModes: audio`, `FOREGROUND_SERVICE_MICROPHONE`, `RECORD_AUDIO`) landed after the installed client was built | Run `npx expo prebuild --clean`, then rebuild the dev client with `npx expo run:ios` / `npx expo run:android` or an EAS build. A Metro reload cannot change the native plist or manifest. |
| Screen lock stops capture | The installed build lacks the background audio mode or foreground microphone service, or the OS suspended the app | Confirm the client was rebuilt after the config change; keep the recording session and Android notification visible, and disable battery optimization for the app on Android. Reopen the session, check elapsed time and `Session.audioPath`, and do not start a second recorder. |
| Recording stopped or partial file | Pause/resume rotated to a new WAV part, an interruption killed the stream, or the app was killed mid-session | Check `Session.audioPath`: it points at the current part. Earlier `<stem>-partN.wav` files stay on device. If the stream died, the recorder reports a typed error; stop the session so the journal reconciles, then start a new one. Do not move or edit parts while a session is active. |
| ASR unavailable | Unsupported OS, missing engine, or denied microphone/speech permission | Check the selector result and permissions; offer demo replay. Do not fabricate a transcript. |
| `transcription_unavailable` (503) | The web proxy has no ASR key, so Qwen3-ASR server transcription is disabled | Save a DashScope key in **Settings → Voice → Transcription → API**. `STUB_MODE=true` does not enable transcription; keep the key in the server process and never expose it as `EXPO_PUBLIC_*`. |
| `settings_locked` (401) | `POST`/`DELETE /v1/settings` was called without a valid admin token (or with a wrong one) | Read the token from `podman logs bingyan-host \| grep "settings token"` (`grep "settings token" .run/logs/server.log` on the development server, or use `SETTINGS_TOKEN`), then enter it in **Settings → AI API → Admin token**. `GET /v1/settings` stays public and returns status only, never the key. |
| Browser support caveat | The demo is opened in a browser outside the tested surface, so failures may be browser-specific | Brave (Chromium), Google Chrome and Chromium on Windows desktop, and Brave (Chromium) on Linux desktop, are tested; Edge, Firefox, Safari, mobile browsers and others are untested. Run the five-step checklist in [`docs/browsers.md`](../docs/browsers.md) before claiming support, and prefer a tested browser for a demo. |
| Transcription provider error (the provider's own message) | Server-side transcription uses the separate DashScope key and base URL from **Settings → Voice → Transcription → API** (the ASR card) with a Qwen3-ASR model, not the chat provider. The chat providers expose no ASR route, so a transcription request configured against one fails with the provider's own response | Set the separate DashScope key and base URL in the ASR API card, or keep transcription on Local. The chat provider only serves translation and study packs, so a missing audio route surfaces as the provider's own error instead of a synthetic `transcription_unsupported_provider` code. |
| "Loading transcription engine…" caption stays visible | The in-browser Whisper pipeline is still starting after the recorder began: engine script, model fetch (a dev-server build downloads ~40-100 MB once) and the WebGPU→WASM probe all run before the first segment | Recording already started, so capture is not lost; wait for the caption to clear and segments to appear. If it never clears, check the vendor URLs return 200 (container: `/vendor/transformers.min.js`, `/vendor/models/<model-id>/config.json`) or CDN reachability, and see the `Could not load the local Whisper engine` row. The caption also clears on stop; a session stopped before the engine is ready simply ends with no transcript rows. |
| `Transcription: network request failed` in the browser | Cloud mode is selected but the proxy container is stopped, not reachable on the page origin, or the provider request failed | Confirm `GET /health` on the same origin, then check the container logs and that the Settings ASR key (DashScope) is saved. Do not fall back to browser Web Speech; a transcript failure should surface as a typed error. |
| `Could not load the local Whisper engine. Tried: <urls>` | None of the engine sources loaded: the vendored `/vendor/transformers.min.js` is absent from this origin (build without `web:vendor` or a stripped image) and the jsDelivr/unpkg fallbacks are unreachable within the 20 s budget — offline, blocked CDNs, or a corporate proxy | Serve the vendored engine from the app's own origin (rebuild with `npm run web:vendor` / the container build) or restore connectivity to the fallback CDNs and retry; no microphone is opened until the engine is ready. If connectivity stays down, switch to Cloud mode with a key (`EXPO_PUBLIC_WEB_ASR=server`) or the Web Speech adapter (`EXPO_PUBLIC_WEB_ASR=browser`). |
| `Local Whisper engine is missing vendor model files on this origin.` | The engine loaded but the pipeline could not fetch the model from `/vendor/models/<model-id>/` (build without `npm run web:vendor`, a `WHISPER_MODEL_ID`/`EXPO_PUBLIC_WEB_WHISPER_MODEL` mismatch, or model files stripped from the image) | Rebuild the image so `/vendor/models/…` and `/vendor/dist/` are served same-origin, and make the vendored model id match the client's `EXPO_PUBLIC_WEB_WHISPER_MODEL`; check `curl -o /dev/null -w "%{http_code}" http://localhost:8080/vendor/models/Xenova/whisper-base/config.json` returns 200. |
| Translation model missing | ML Kit language pair not downloaded, or the device cannot download it | Start the model download, switch to cloud mode when consent and connectivity allow, or keep the degraded on-device label. |
| Cloud consent denied | `translation_cloud` or `summary_cloud` scope was not granted | Stay on-device for translation and use the local extractive pack. Explain the limitation in the banner. |
| Offline | No network while the cloud lane is selected | Keep on-device lanes running; the cloud lane resumes when connectivity returns. |
| Proxy unreachable | Server not running or wrong `EXPO_PUBLIC_API_BASE_URL` | Start `npm run server`, confirm `GET /health`, check the base URL, or continue with the local fallback. |
| Crash recovery | App killed during a session or pack job | On launch, the recorder journal reconciles the open session; a retried pack job reuses persisted chunks and never re-calls the provider for completed chunks. |
| Schema-invalid pack | The provider returned malformed JSON or an entry that cites a segment id outside the request (the proxy answers `502 invalid_provider_response`), or the merged pack is not a valid `LecturePack JSON v2` document | The job retries the chunk, then falls back to the local extractive provider. If the fallback is also invalid, surface a typed error and no pack is saved. |
| Study pack content is wrong or incomplete | The Skill instructions or the transcript quality | Run `npm run pack:extract` on a saved transcript, compare the output with `.opencode/skills/study-pack/references/testing.md`, adjust `SKILL.md` and re-run; no rebuild is needed. The proxy keeps the Skill files it loaded, so restart it after the edit. |
| "View study pack" stays on "Generating study pack…" | The cloud provider is slow or unreachable | Wait for the run to finish, or press **Retry study pack** after the error, which falls back to the local provider. |
| "No transcript was captured, so there is nothing to turn into a study pack." | The session produced no finalized text (silence gate, engine not loaded, microphone problem) | Record again and check the transcript rows. |
| Saved is empty after a page reload | Browser storage is unavailable or was cleared: private browsing, or the site data for the app was cleared. A page that falls back to the in-memory store keeps working but does not persist. | Nothing can be restored: there are no accounts and no cloud sync. Record again; the session is saved while browser storage is available. A pack from demo replay is kept in memory only and is not expected to survive a reload. |
| A citation does not open the transcript line | The pack belongs to a session that is no longer saved, or it was opened without a session id | Open the session from **Saved** and tap the citation in its **Study pack** tab, which switches to **Transcript** and highlights the cited line. |
| `Unexpected token '<', "<!doctype"... is not valid JSON` when saving Settings or during a cloud call on the development server | The web app is calling the web server's own origin instead of the proxy (stale bundle started before this behavior existed, or `EXPO_PUBLIC_API_BASE_URL` pointing at the web server) | Restart with `npm run dev:restart`, hard-reload, and confirm `GET http://localhost:8787/health` answers JSON. |

## Hardware gate checklist

These gates are user-run on physical devices, not in CI. Named devices:
iPhone 15 Pro or newer on iOS 26; Pixel 8/9 or Galaxy S24/S25 on Android 14 or
newer. Capture evidence for each gate; a passing local test does not replace a
device run.

Fixture replay command (deterministic, no device required):

```sh
npm test -- src/features/demo
```

In the app, the equivalent is `npm run start`, then Demo, then Run replay.

### G0 — Development build and 30-minute screen-off capture

1. Rebuild the native client after the `expo-audio` config change: run
   `npx expo prebuild --clean`, then `npx expo run:ios` or
   `npx expo run:android`, or start an EAS build. A Metro reload does not apply
   the new `UIBackgroundModes: audio`, `FOREGROUND_SERVICE_MICROPHONE`, or
   `RECORD_AUDIO` entries.
2. Install the rebuilt development build on both named devices.
3. Grant microphone and speech-recognition permissions.
4. Start a session; confirm a `.wav` part is written and `Session.audioPath` is
   set. Pause and resume once to confirm the next part is `<stem>-part2.wav`
   and that `audioPath` follows it.
5. Lock the screen for 30 minutes while the AudioStream path keeps recording.
6. Reopen the app and confirm the session, elapsed time, journal, and WAV parts
   are intact.

Evidence: start and end screen recordings, elapsed-time and `audioPath`
screenshots, the part file list, and the absence of crash logs. Pass: screen-off
capture continues on the AudioStream path, with no crash and no lost session.
Fail: fix the build blocker or submit the demo path and state the live path as
unverified.

### G1 — iOS 60-minute ASR

1. On iPhone 15 Pro or newer with iOS 26, record a 60-minute Chinese lecture.
2. Watch for unrecovered gaps and confirm the transcript continues across the
   session.
3. Spot-check at least 30 segments against the audio and record the WER.

Evidence: screen recording, segment sample sheet, WER spot-check. Pass: a
continuous transcript with a WER spot-check at or below the 30-35% gate. Fail:
cap the live demo at 20 minutes and lead with demo replay.

### G2 — Android 30-minute ASR

1. On a Pixel 8/9 or Galaxy S24/S25 with Android 14 or newer, record a
   30-minute Chinese lecture with sherpa-onnx.
2. Confirm the transcript is continuous and the app did not crash.
3. Spot-check at least 30 segments and record the WER.

Evidence: screen recording, segment sample sheet, WER spot-check. Pass: no crash
and a WER spot-check at or below the 30-35% gate. Fail: mark Android live
capture experimental and demo on iOS.

### G3 — Translation quality and p95

1. Translate a 30-segment sample into English and Spanish.
2. Confirm each row carries its lane label and that weak output is escalated or
   labeled.
3. Record call durations and compute p95.

Evidence: latency table or log, screenshots of both lanes, quality notes. Pass:
usable output and p95 at or below 2.5 s. Fail: require the consent-gated cloud
lane for the demo or lower the claim to on-device best effort.

### G4 — 30-minute transcript to pack

1. Finish a 30-minute session and run the study-pack job.
2. Validate the result with `validateLecturePackV2`.
3. Confirm that the three sections exist (`important`, `classContent` and
   `extra`), that every entry cites a real segment id, and that homework and
   exam notes carry the date when one was stated.

Evidence: exported pack JSON plus validator output. Pass: a schema-valid pack
with valid citations. Fail: use the local extractive provider, mark provenance
`local_extractive`, and keep the cloud path out of the demo.

### G5 — Recovery

1. Put the device in airplane mode during a cloud request.
2. Kill the app during a live session, then reopen it.
3. Kill the app during a pack job, then retry the job.
4. Force a cloud timeout and confirm the local fallback completes.

Evidence: screen recording, job status before and after, pack provenance. Pass:
stitching resumes, the job resumes without duplicate provider calls, and the
pack completes. Fail: disable the affected automatic path in the demo and
document the manual recovery step.

## Development build

- Expo Go is unsupported for any flow that touches native modules.
- Native config changes from `expo-audio` require `npx expo prebuild` and a new
  dev or EAS build; restarting Metro does not update the plist or manifest.
- Build the native projects with `expo prebuild` or EAS on a machine with the
  Android and iOS toolchains; those commands are user-run.
- The router shell and pure screens still bundle for the web export used by
  `npm run export:check`.
- The proxy is an ordinary Node process and needs no native build.
