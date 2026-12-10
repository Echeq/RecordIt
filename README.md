# RecordIt

A consented lecture recorder that shows a Chinese transcript with one live
English or Spanish lane, then turns the lecture into a study pack.

Hackathon category: Campus Product — a product built from the perspective of
university students' needs.

## Status

Shipped: the Expo web demo served by the distroless container (web + proxy on
port 8080), with a supported native Android/iOS development build; the
Hustoday-style shell; in-browser Local Whisper; Cloud AI providers; admin-token
settings; pause/resume/stop; the loading screen; a study pack generated when
a real recording stops; sessions saved on the device and listed under
**Saved**; and demo replay.

**Not yet shipped:** Hustoday code integration, cross-session memory and
accounts. Cloud study packs, like real-provider translation, have only been
exercised in stub mode and remain pending validation with a valid key.

## Browser support

Tested: recent **Brave (Chromium) desktop on Linux** (Local Whisper, microphone,
loading/start/pause/stop, Cloud proxy stub). Every other browser — Chrome,
Edge, Firefox, Safari (macOS/iOS), Chrome Android, Samsung Internet, Opera and
other mobile browsers — is **untested**; do not claim support. See
[docs/browsers.md](docs/browsers.md) for constraints and the test checklist.

## What the MVP does

- Records a Chinese-taught lecture with one tap, after a consent gate.
- Shows Chinese ASR segments live, with interim text and finalized segments.
- Translates finalized segments on device with ML Kit, best effort, into the
  selected English or Spanish lane. A toggle retargets finalized rows; the two
  lanes are never shown at the same time.
- Generates a post-class study pack when a real recording stops: the live
  screen shows "Generating study pack…" and then enables **View study pack**;
  if generation fails, it shows the reason and a **Retry study pack** button.
  A pack (`LecturePack JSON v2`) has three sections, shown in this order:
  **Important** (homework, exams with the date as it was stated, and
  highlighted topics), **Class content** (topic, summary, key points and a
  glossary with the Chinese, English and Spanish form of each term) and
  **Extra** (remarks that are not important for study). Every entry cites the
  transcript segments it comes from. The on-device extractive provider
  runs unless **Translation + Study Pack** is set to **API** and the learner
  leaves **cloud summary** ticked in the consent gate (the box starts checked
  when the API translation pipeline is selected; untick it to build the pack
  on the device), in which case the companion
  proxy's cloud provider runs and, if it fails with a provider or payload
  error, the local provider takes over. When the proxy is in stub mode (no
  provider key), the on-device pack is used instead. The on-device provider
  classifies segments with keyword rules for Chinese and English, ignoring
  transcript noise (repeated fragments from speech recognition) and
  normalising Traditional Chinese for those rules, and it detects a date given
  as a month alone (for example 11月). Its glossary lists terms without
  translations; the screen then says that translations are available with a
  cloud pack.
- Saves each session on the device. On the web the transcript, its
  translations, the consent record and the study pack are stored in the
  browser (IndexedDB, or in memory for the current page when the browser does
  not provide it) and survive a page reload; native builds keep SQLite.
  Saving never uploads anything. **RecordIt → Saved** lists every session
  saved on the device, most recent first: date, duration, number of transcript
  lines and whether it has a cloud or an on-device study pack. Tapping a
  session opens a screen with two tabs: **Transcript** (the whole transcript,
  line by line, with its time and its translation, kept as it was
  transcribed) and **Study pack** (the three sections). Tapping a citation in
  the study pack opens the matching transcript line and highlights it. The
  session screen can delete the session, which removes its transcript and
  study pack from the device. Clearing the browser's site data for the app
  also removes the saved sessions.
- Exports the finished pack as `LecturePack JSON v2`.
- Recovers from iOS 18-25 recognizer restarts, app kills, and cloud failures;
  the study-pack job is resumable and falls back to a local extractive provider.
- Replays a recorded fixture offline in Demo mode, with a persistent DEMO badge
  that also labels its pack on the study-pack screen and at the top of Saved;
  a replay pack is kept in memory only. Packs from real recordings carry no
  badge.

ASR runs on device (Apple on iOS 26, sherpa-onnx on Android). On the web,
Local mode runs Whisper entirely in the browser through Transformers.js:
on-device compute with no server and no API key, and audio never leaves the
device. In the shipped container the Whisper engine and both models are vendored
into the app's own origin (`/vendor/…`), so there is no CDN fetch, no key, and
no first-use download — transcription is ready instantly; a dev-server build
still fetches the model once (~40-100 MB) and caches it in the browser. Cloud
mode sends 5 s audio segments to the companion proxy and then the
transcription provider. Translation runs on
device first; the cloud is a consent-gated fallback through a local proxy. On
mobile no raw audio is uploaded. Provider keys exist only in the server
process.
The MVP has no Hustoday or Bingyan integration; the pack export is the seam for
a future one.

In Local mode the browser captures PCM through an `AudioContext` forced to
16 kHz, falling back to the device rate with decimation when the browser ignores
the request, and enables echo cancellation, noise suppression and automatic
gain control. A 5 s buffer whose RMS is below the silence gate is skipped,
transcription runs with `no_repeat_ngram_size: 3`, repeated phrases are
collapsed, and Chinese sessions pass a Simplified-Chinese `initial_prompt`.

Local runs on the user's device, so speed follows the hardware: a PC
transcribes comfortably, while phones are slower, especially iPhone/Safari,
where WebGPU and WASM are more constrained. Cloud AI runs on the proxy and the
provider API and is the recommended path for phone demos.

## Prerequisites

- Node.js 18 or newer and npm
- For hardware runs: an Expo development build on a supported device
  (iPhone 15 Pro or newer on iOS 26; Pixel 8/9 or Galaxy S24/S25 on Android 14+)
- Optional: a local `.env` copied from `.env.example` for the proxy

## Quick start

New to the project? See [Install](docs/install.md) for the container quick
start, AI setup, phone testing and troubleshooting.

```sh
npm install
npm run typecheck
npm test
npm run lint
npm run export:check
```

Start the app and, in a second terminal, the companion proxy:

```sh
npm run start
npm run server
```

The proxy serves health, translation, and study-pack endpoints. Its own tests
run with `npm run server:test`.

### Run options

- **UI-only demo in Expo Go**: `EXPO_PUBLIC_MOCK_MODE=true npx expo start`
  replays recorded fixtures, so no native recording or ASR is needed.
- **Android development build**: `npx expo run:android` builds and installs a
  native client on a connected device or emulator.
- **iOS from Linux (EAS cloud build)**:
  `npx eas-cli build --profile development --platform ios` builds in the cloud
  and returns an installable client. EAS requires an Expo account and Apple
  credentials (an Apple Developer account plus an app-specific password or a
  provisioning profile).

After changing any native config (for example the `expo-audio` plugin), rebuild
the development client with `npx expo prebuild` and `npx expo run:ios` /
`npx expo run:android` (or an EAS build). A Metro reload does not apply native
changes, and Expo Go is unsupported.

## Development

```sh
git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git && cd RecordIt-Bingyan-Competition2026
nvm use
npm ci
cp .env.example .env
npm run dev:up
```

Open [http://localhost:8081](http://localhost:8081). See
[CONTRIBUTING.md](CONTRIBUTING.md) for commands, project layout and the PR
checklist.

## Demo mode

Schedule (`/`) and Notes (`/notes`) are placeholder screens; the working flows
start in the Tools tab (`/tools`) under **RecordIt**. In the browser, recording
uses the real microphone, which needs **HTTPS or localhost**; Local mode
transcribes with in-browser Whisper (no key), while Cloud mode sends segments
to the companion proxy's server Whisper. See
[Container demo](#container-demo-web-only) for the tunnel note.

```sh
EXPO_PUBLIC_MOCK_MODE=true npm run start
```

Open Demo and select Run replay. The replay uses local fixtures and the local
extractive provider by default: no microphone, ASR, or network is required, and
the DEMO badge stays on screen. The generated pack opens in the study-pack
screen, where export works the same way as for a live session; a citation
opens the matching line of the transcript when the pack belongs to a saved
session.

## Container demo (web only)

The Expo web export and the companion proxy can run together in one
distroless Podman image:

```sh
npm run container:build
npm run container:run
# open http://localhost:8080
```

The container build sets `EXPO_PUBLIC_MOCK_MODE=false`, so the web demo records
from the real browser microphone (`getUserMedia` / `MediaRecorder`). In Local
mode, transcription runs **in the browser** with Whisper (Transformers.js):
the engine and model ship with the image at `/vendor/*`, so there is no CDN
fetch, no Hugging Face download, no key, and instant first use; audio never
leaves the device. In
Cloud mode, each 5 s segment goes to the proxy's `POST /v1/transcribe`.
Recording needs **HTTPS or localhost** because browsers
block the microphone on plain LAN HTTP: a phone that opens
`http://<lan-ip>:8080` loads the UI but never gets the mic prompt. Open
`http://localhost:8080` on the host, or put an HTTPS tunnel in front for a
phone. `cloudflared` is not installed by default:

```sh
omarchy pkg add cloudflared
cloudflared tunnel --url http://localhost:8080
```

Open the printed `https://…trycloudflare.com` URL on the phone. The tunnel needs
no same-Wi-Fi network and no firewall change; `ngrok http 8080` is an
alternative.

Local (in-browser) Whisper needs no key. The key only unlocks the proxy's
server Whisper plus live translation and study packs: without one the host
still starts and `/health` works, but cloud transcription returns
`503 transcription_unavailable`. To enable cloud transcription, live
translation and live study packs, run the container with a key and stub mode
off (placeholders only — never commit a real key):

```sh
podman run -d --name bingyan-host -p 8080:8080 \
  -e OPENAI_API_KEY="<your-key>" \
  -e STUB_MODE=false \
  bingyan-recordit:distroless
```

`/v1/transcribe` needs `OPENAI_API_KEY`; `STUB_MODE=false` is what makes
translation and study packs call the live provider too. URL-only SPA routes and
`/health` work over LAN HTTP; only the microphone prompt is blocked. On-device
native ASR, ML Kit translation and native SQLite remain unavailable in the
container; use a device development build for those. See
[docs/container.md](docs/container.md) for commands, the healthcheck, image
size and Podman notes.

## Configure the AI provider (web)

RecordIt → Settings has **two credential cards** that are configured
independently.

**Translation + Study Pack → API** selects the chat provider: pick the provider
pill **OpenAI**, **DeepSeek**, **PPIO** or **Generic (custom URL)**, paste the
chat API key and the admin token, then press **Save**. The base URL and default
chat model are filled automatically, and the model tabs show the exact model
id. The base URL lives under an **Advanced** toggle on each card (collapsed by
default); PPIO fills the OpenAI-compatible base URL
`https://api.ppio.com/openai/v1` (the proxy appends `/chat/completions`) and
defaults to the recommended `zai-org/glm-5.3-flash`. Generic has no preset
base URL, so it expands Advanced for you to type one.

PPIO chat models (CNY per million tokens; source: PPIO pricing page, Dec 2026):

| Model id | Input | Output |
| --- | --- | --- |
| `zai-org/autoglm-phone-9b-multilingual` | ¥0.25/Mt | ¥1/Mt |
| `tencent/hy4-flash` | ¥0.5/Mt | ¥2/Mt |
| `zai-org/glm-5.3-flash` | ¥0.8/Mt | ¥2.8/Mt |

The full chat endpoint is `https://api.ppio.com/openai/v1/chat/completions`.
The Settings field stores only the base URL; a stored `.../openai` or legacy
`https://api.ppinfra.com/v3/openai` is normalized to
`https://api.ppio.com/openai/v1` on load.

**Voice → Transcription → API** (the ASR API card) owns its own **OpenAI API
key**, **Transcription model** and **Admin token** for server-side speech to
text; its base URL is under the card's **Advanced** toggle and is auto-filled.
It is independent of the chat provider, so a DeepSeek or PPIO chat key can be
paired with a separate OpenAI transcription key, and changing one card never
touches the other.

Each card has its own **Save** button and configuration status line. **Save**
pushes the credentials to the companion proxy's `POST /v1/settings`, so no
`-e OPENAI_API_KEY` is needed, and the keys are never returned to the browser.
The button reports its own progress: **Saving…** while the request is in
flight, **Saved ✓** for three seconds after the proxy accepts it, and **Save
failed** plus the reason when the key is missing, the proxy rejects the token
or the request fails. A successful save also refreshes the card's summary:

- **Provider**, **Base URL** and the model name, read back from the proxy.
- **Key** shown masked as `sk-…` plus the last four characters. The full key
  never leaves the proxy and is never re-displayed.
- **Saved to the proxy (memory)**: the proxy holds the key only in memory, so a
  restart clears it and the page must save again.

Both cards also have a **Test connection** button. It asks the proxy to use the
*saved* credentials against the provider and shows **Testing…**, then **OK**
with the provider's reply or the provider's own error message. For **Translation
+ Study Pack** the probe sends a one-token chat completion; for **Voice →
Transcription → API** it uploads a 0.25 s silent WAV to the transcription
endpoint, which verifies the OpenAI key, base URL and model without sending
real audio. A probe stops after 10 seconds, and a provider rejection such as an
invalid key, a wrong base URL or an unknown model comes back as a readable
error. Test connection needs a saved key; save the card first.

A rejected admin token shows **Admin token incorrect — use the token from
`podman logs bingyan-host`.** The proxy answers `401 settings_locked` when the
`x-settings-token` header is missing or wrong. Read the token from the running
container:

```sh
podman logs bingyan-host | grep "settings token"
```

The log prints `[server] settings token: XXXXXXXX` once at startup. When
`SETTINGS_TOKEN` is set, the log prints `[server] SETTINGS_TOKEN is set`
instead and the admin token is that value. Paste it into the **Admin token**
field of the card you are saving; it is kept in this tab's `sessionStorage`
only.

`bingyan-host` is the container's name only when it was started with
`--name bingyan-host`; list the real name with
`podman ps --format "{{.Names}}  {{.Image}}  {{.Ports}}"`. The container log
keeps one line per start; add `| tail -1` to read the token of the latest
start. The development server (`npm run dev:up`) is a separate proxy. From
the repository root, read its token from `.run/logs/server.log`:

```sh
grep "settings token" .run/logs/server.log
```

For details, see the
[install guide](docs/install.md#where-to-find-the-admin-token).

**Clear** removes the chat key with `DELETE /v1/settings`.

- The proxy keeps both keys **in memory only**, so restarting it clears them.
  Reload the page after a restart to push remembered keys again.
- **Remember on this device** stores a key in this browser's `localStorage`.
  Turn it off to keep the key in memory for the current tab only.
- Use `localhost` or HTTPS, and never expose the proxy publicly: anyone who can
  reach it could use the configured keys.

RecordIt → Settings has **two independent pipeline groups**, and any combination
is allowed:

1. **Voice → Transcription**: **Local** runs in-browser Whisper (Balanced
   `base` or Accurate `small` model) with no key and no audio upload. **API**
   posts short segments to the companion proxy's server transcription endpoint
   (`POST /v1/transcribe`), using the separate OpenAI credentials set in the ASR
   API card.
2. **Translation + Study Pack**: **Local** uses ML Kit on native and the local
   extractive study-pack provider; on the web translation is native-only, so
   switch this group to API. **API** calls the configured provider's chat
   endpoint (OpenAI/DeepSeek/PPIO/Generic) through the proxy.

| ASR group | Translation + pack group | Where ASR runs | Where translation / pack runs |
| --- | --- | --- | --- |
| Local | Local | In-browser Whisper (native: on-device ASR) | Native ML Kit + local extractive pack (web: native-only) |
| Local | API | In-browser Whisper (native: on-device ASR) | Proxy + provider chat API |
| API | Local | Server Whisper (`POST /v1/transcribe` on the proxy) | Native ML Kit + local extractive pack (web: native-only) |
| API | API | Server Whisper (`POST /v1/transcribe` on the proxy) | Proxy + provider chat API |

API transcription requires the **Use cloud transcription** consent, because the
audio segments leave the device. API translation defaults the cloud-translation
consent on when a provider is configured, and an admin token protects key
changes. A cloud study pack follows its own consent box: with **Translation + Study
Pack** set to **API**, the **cloud summary** box starts checked in the consent
gate (the learner can untick it to build the pack on the device) and the cloud
provider generates the pack only while it stays ticked and the proxy has a
provider key (in stub mode the on-device pack is used instead); otherwise the
on-device extractive provider does.

The cloud pack is driven by a Skill file: the proxy sends the chat model the
extraction instructions in `.opencode/skills/study-pack/SKILL.md` and the
transcript as JSON data, never as instructions, and the model has no tools.
A transcript of at most 14,000 characters goes to the model as the whole
lecture in one request; a longer one is split on segment boundaries,
extracted part by part and merged by the model through the proxy. The proxy
and the app reject any pack entry that cites a segment that does not exist,
and the provider key never enters a prompt, a log or a response. To run the
same extraction on a saved transcript and print the pack, use
`npm run pack:extract -- <transcript.json>`; with `--local` it uses the
on-device provider and needs no key, for example with the Chinese fixture:

```sh
npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-zh.json --local
```

Without `--local` the command calls the cloud provider and needs
`OPENAI_API_KEY` (optionally `OPENAI_BASE_URL` and `OPENAI_MODEL`). Example
transcripts (`lecture-zh.json`, `lecture-en.json`, `lecture-injected.json`)
are in `.opencode/skills/study-pack/fixtures/`. The Skill file can be edited
and re-run without rebuilding;
`.opencode/skills/study-pack/references/testing.md` explains the workflow.

The **Voice → Transcription → API** card offers three transcription models:

| Transcription model | What it is | Cost |
| --- | --- | --- |
| `whisper-1` | OpenAI's original speech-to-text model | Paid per audio minute |
| `gpt-4o-transcribe` | OpenAI's newer, more accurate model | Paid per audio minute |
| Custom | Any OpenAI-compatible `/audio/transcriptions` model id | Provider-dependent |

Local is free and runs on the device. OpenAI API transcription is **paid per
audio minute**, billed to the separate OpenAI key entered in the ASR API card;
the key is never shared with the chat provider. The card defaults its base URL
to `https://api.openai.com/v1`, and because transcription no longer depends on
the chat provider, any chat provider (OpenAI, DeepSeek, PPIO or Generic) can be
combined with API transcription.

## Local model options

In Local mode the web build ships two multilingual Whisper models from the same
family. Both handle Chinese and English, and both are vendored so they work
offline after load with no first-use download.

| Option | Model | Size (q8) | Best for |
| --- | --- | --- | --- |
| Balanced | `whisper-base` (74M) | ~50 MB | Phones, demos, low-end hardware |
| Accurate | `whisper-small` (244M) | ~250 MB | Desktops, technical English, final demo |

On a desktop pick **Accurate**; on a phone use **Balanced** or **Cloud AI**.
Change it in **RecordIt → Settings → Local model** (web only); the choice
applies to the next recording and is stored per device. See
[docs/local-models.md](docs/local-models.md) for the full comparison and the
`WHISPER_MODEL_IDS` build control.

## Project structure

```text
.
├── .env.example
├── .gitignore
├── .opencode/
│   └── skills/
│       └── study-pack/
├── README.md
├── app.config.ts
├── babel.config.js
├── eslint.config.js
├── jest.config.js
├── metro.config.js
├── package-lock.json
├── package.json
├── product/
│   ├── README.md
│   └── user-flow.md
├── src/
│   ├── __tests__/
│   ├── app/
│   │   ├── (session)/
│   │   ├── _layout.tsx
│   │   ├── demo.tsx
│   │   ├── index.tsx
│   │   └── me.tsx
│   ├── bingyan/
│   ├── constants/
│   ├── domain/
│   ├── features/
│   ├── server/
│   ├── ui/
│   │   ├── __tests__/
│   │   ├── components/
│   │   ├── README.md
│   │   ├── index.ts
│   │   └── tokens.ts
│   ├── README.md
│   ├── config.ts
│   ├── env.ts
│   └── index.ts
└── tsconfig.json
```

`node_modules/` and `dist/` are generated and omitted. `src/bingyan/` is an
untouched scaffold for a future integration and is not used by the MVP.

## Submission structure

- [Product requirements](product/README.md) — problem, users, scope, processing
  policy, hardware gates, decisions, success criteria.
- [User flow](product/user-flow.md) — the end-to-end flow with degraded and
  recovery branches, plus the screen map.
- [Implementation notes](src/README.md) — architecture, data flow, local run,
  environment variables, runbook, and the G0-G5 hardware checklist.
- [Companion proxy](src/server/README.md) — endpoints, modes, errors, and
  security notes.
- [Container image](docs/container.md) — distroless web demo image, build/run
  commands, healthcheck and native-module limitations.
- [Browser support](docs/browsers.md) — what is tested, what is untested, known
  constraints and the promotion checklist.

## Development build

Recording, ASR, ML Kit translation, SQLite, and sharing are native modules and
do not run in Expo Go. Use an Expo development build. `expo prebuild` and EAS
builds are user-run on a machine with the Android and iOS toolchains; this
repository does not run them from its scripts. The router shell and pure screens
still bundle for `npm run export:check`.
