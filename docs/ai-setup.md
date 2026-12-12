# Set up the AI key

RecordIt records a lecture and builds an on-device study pack without any
key. An API key adds cloud speech recognition, live translation and a study
pack built by an AI model. The settings live in **RecordIt → Settings**, which
has two credential cards that are configured independently.

## Index

- [What you need](#what-you-need)
- [Steps](#steps)
- [Providers](#providers)
- [Transcription key](#transcription-key)
- [Good to know](#good-to-know)
- [Running on a phone app (development build)](#running-on-a-phone-app-development-build)
- [How local transcription works](#how-local-transcription-works)

## What you need

- **The admin token of the running proxy.** The proxy prints it once when it
  starts, as `[server] settings token: XXXXXXXX`.
  - Container: `podman logs bingyan-host | grep "settings token"`. Add
    `| tail -1` to read the token of the latest start.
  - Development server: `grep "settings token" .run/logs/server.log`, run
    from the repository root.
  - When `SETTINGS_TOKEN` is set, the log prints `[server] SETTINGS_TOKEN is
    set` instead, and the admin token is that value.
  - Details: [Where to find the admin token](install.md#where-to-find-the-admin-token).
- **An API key from a provider:** OpenAI, DeepSeek, PPIO, or any
  OpenAI-compatible service (Generic).

## Steps

1. Open **RecordIt → Settings**.
2. Choose the provider: **OpenAI**, **DeepSeek**, **PPIO** or **Generic (custom URL)**.
3. Paste the API key and the admin token.
4. Press **Save**.
5. Press **Test connection**.

## Providers

**Translation + Study Pack → API** selects the chat provider. The base URL
and default chat model are filled automatically, and the model tabs show the
exact model id. The base URL lives under an **Advanced** toggle on each card
(collapsed by default). Generic has no preset base URL, so it expands
Advanced for you to type one.

PPIO fills the OpenAI-compatible base URL `https://api.ppio.com/openai/v1`
(the proxy appends `/chat/completions`) and defaults to the recommended
`zai-org/glm-5.3-flash`.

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

## Transcription key

The **Voice → Transcription → API** card holds the key for cloud speech
recognition: Alibaba Cloud Model Studio (百炼, Bailian) transcribes the recorded
audio with its Qwen models (Qwen3-ASR). The card has a single provider pill,
**Alibaba Cloud Bailian (Qwen3-ASR)**; no other cloud ASR provider is offered.
Setting it up takes two values, like the **Translation + Study Pack** card: the
Alibaba Cloud API key and the admin token of the companion proxy.

1. Create an API key at
   [bailian.console.aliyun.com](https://bailian.console.aliyun.com).
2. In RecordIt, open **Tools → RecordIt → Settings**.
3. In the **Voice → Transcription → API** card, paste the API key and the admin
   token and press **Save**. The base URL
   `https://dashscope.aliyuncs.com/api/v1` and the model `qwen3-asr-flash` are
   filled in automatically.
4. Press **Test connection**.
5. Choose **API** for **Voice → Transcription**.

The card offers the two Qwen3-ASR models and a Custom id:

| Model | How it is sent | Price per hour |
| --- | --- | --- |
| `qwen3-asr-flash` (default) | Each 5-second buffer is sent as one request | About CNY 0.79 |
| `qwen3-asr-flash-realtime` | The realtime service; the app sends **2-second buffers** so rows appear sooner | About CNY 1.19 |
| Custom | Another model id that Alibaba Cloud Bailian accepts | Depends on the model |

The default model buffers 5 s of PCM per request; the realtime model buffers
2 s. Shorter buffers only change how soon a row appears: each finalized row
still feeds translation and the study pack unchanged.

The ASR card saves on its own. Its **Save** sends only `transcriptionApiKey`,
`transcriptionBaseUrl`, `transcriptionApi` and `transcribeModel`, so cloud
transcription can be configured without a chat key. Omitting `apiKey` keeps the
current chat credentials, and **Clear** sends `transcriptionApiKey: ""` while
leaving them intact.

The base URL is under the card's **Advanced** toggle. If the Bailian console
shows the account a workspace-specific address (it then contains the workspace
id and still ends in `/api/v1`), use that address instead; the browser remembers
it.

Prices come from Alibaba Cloud's public price page (December 2026, China
region): `qwen3-asr-flash` costs CNY 0.00022 per second (about CNY 0.79 per
hour) and `qwen3-asr-flash-realtime` CNY 0.00033 per second (about CNY 1.19
per hour). Free quotas are shown on that page; check the console for current
conditions.

A live check with a real Alibaba Cloud key is the remaining verification step.

The proxy also still accepts an OpenAI-compatible transcription service for
advanced users, configured only with the `OPENAI_*` environment variables or a
direct `POST /v1/settings`; the Settings card no longer offers that provider.

## Good to know

### Keys

- The proxy keeps both keys **in memory only**, so restarting it clears them.
  Reload the page after a restart to push remembered keys again.
- **Remember on this device** stores a key in this browser's `localStorage`.
  Turn it off to keep the key in memory for the current tab only.
- After a save, the card shows the provider, the base URL and the model name,
  read back from the proxy. The key is shown masked as `sk-…` plus the last
  four characters. The full key never leaves the proxy and is never shown
  again.
- **Clear** on the **Translation + Study Pack** card removes the chat key with
  `DELETE /v1/settings`. **Clear** on the ASR card sends a partial update with
  `transcriptionApiKey: ""`, so the chat key stays.
- Use `localhost` or HTTPS, and never expose the proxy publicly: anyone who
  can reach it could use the configured keys.

### Save and Test connection

- **Save** sends the credentials to the proxy's `POST /v1/settings`, so no
  `-e OPENAI_API_KEY` is needed, and the keys are never returned to the
  browser.
- The Save button shows **Saving…** while the request is in flight, **Saved ✓**
  for three seconds after the proxy accepts it, and **Save failed** plus the
  reason when the key is missing, the proxy rejects the token or the request
  fails.
- A rejected admin token shows **Admin token incorrect — use the token from
  `podman logs bingyan-host`.** The proxy answers `401 settings_locked` when
  the `x-settings-token` header is missing or wrong.
- The admin token is kept in the tab's `sessionStorage` only.
- **Test connection** asks the proxy to use the *saved* credentials against
  the provider. It shows **Testing…**, then **OK** with the provider's reply
  or the provider's own error message. It needs a saved key, so save the card
  first.
- For **Translation + Study Pack** the probe sends a one-token chat
  completion. For **Voice → Transcription → API** it sends a 0.25 s silent
  clip, which verifies the Alibaba Cloud key, base URL and model without
  sending real audio: as a WAV data URI with `qwen3-asr-flash`, or as silent
  PCM over the realtime WebSocket with `qwen3-asr-flash-realtime`.
- A probe stops after 10 seconds. A provider rejection, such as an invalid
  key, a wrong base URL or an unknown model, comes back as a readable error.

### Two independent pipeline groups

Settings has **two independent pipeline groups**, and any combination is
allowed:

1. **Voice → Transcription**. **Local** runs in-browser Whisper (Balanced
   `base` or Accurate `small` model) with no key and no audio upload. **API**
   posts PCM buffers (5 s by default, 2 s with the realtime model) to the
   companion proxy's server transcription endpoint (`POST /v1/transcribe`),
   using the separate Alibaba Cloud key and Qwen model set in the ASR API
   card.
2. **Translation + Study Pack**. **Local** uses ML Kit on native and the local
   extractive study-pack provider; on the web translation is native-only, so
   switch this group to API. **API** calls the configured provider's chat
   endpoint (OpenAI/DeepSeek/PPIO/Generic) through the proxy.

| ASR group | Translation + pack group | Where ASR runs | Where translation / pack runs |
| --- | --- | --- | --- |
| Local | Local | In-browser Whisper (native: on-device ASR) | Native ML Kit + local extractive pack (web: native-only) |
| Local | API | In-browser Whisper (native: on-device ASR) | Proxy + provider chat API |
| API | Local | Alibaba Cloud Qwen3-ASR (`POST /v1/transcribe` on the proxy) | Native ML Kit + local extractive pack (web: native-only) |
| API | API | Alibaba Cloud Qwen3-ASR (`POST /v1/transcribe` on the proxy) | Proxy + provider chat API |

### Consent rules

- API transcription requires the **Use cloud transcription** consent, because
  the audio segments leave the device.
- API translation defaults the cloud-translation consent on when a provider is
  configured. An admin token protects key changes.
- A cloud study pack follows its own consent box. With **Translation + Study
  Pack** set to **API**, the **cloud summary** box starts checked in the
  consent gate. The learner can untick it to build the pack on the device.
- The cloud provider generates the pack only while that box stays ticked and
  the proxy has a provider key. In stub mode (no provider key), the
  on-device pack is used instead.
- If the cloud provider fails with a provider or payload error, the local
  provider takes over. If generation fails, the live screen shows the reason
  and a **Retry study pack** button.
- The on-device pack has a glossary without translations. The screen then
  says that translations are available with a cloud pack.

### How the cloud pack is built

- The proxy sends the chat model the extraction instructions in
  `.opencode/skills/study-pack/SKILL.md` and the transcript as JSON data,
  never as instructions. The model has no tools.
- A transcript of at most 14,000 characters goes to the model as the whole
  lecture in one request. A longer one is split on segment boundaries,
  extracted part by part and merged by the model through the proxy.
- The proxy and the app reject any pack entry that cites a segment that does
  not exist. The provider key never enters a prompt, a log or a response.
- If the model returns a pack with an empty `courseSummary.sections`, the proxy
  retries once with a corrective repair prompt. If the correction is still
  empty, the error says the transcript is saved and suggests retrying or
  choosing On-device Basic.
- The Skill file can be edited and re-run without rebuilding.
  `.opencode/skills/study-pack/references/testing.md` explains the workflow.
- To run the same extraction on a saved transcript and print the pack, use
  `npm run pack:extract -- <transcript.json>`. With `--local` it uses the
  on-device provider and needs no key:

  ```sh
  npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-zh.json --local
  ```

- Without `--local` the command calls the cloud provider and needs
  `OPENAI_API_KEY` (optionally `OPENAI_BASE_URL` and `OPENAI_MODEL`). Example
  transcripts (`lecture-zh.json`, `lecture-en.json`, `lecture-injected.json`)
  are in `.opencode/skills/study-pack/fixtures/`.

## Running on a phone app (development build)

Recording, speech recognition, ML Kit translation, SQLite and sharing are
native modules. They do not run in Expo Go, so they need an Expo development
build on a device.

Supported devices for hardware runs: iPhone 15 Pro or newer on iOS 26, and
Pixel 8/9 or Galaxy S24/S25 on Android 14 or newer.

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

After changing any native config (for example the `expo-audio` plugin),
rebuild the development client with `npx expo prebuild` and `npx expo run:ios`
/ `npx expo run:android` (or an EAS build). A Metro reload does not apply
native changes, and Expo Go is unsupported.

### Run the app from source

```sh
nvm use
npm ci
cp .env.example .env   # optional: settings for the proxy
npm run dev:up
```

Open http://localhost:8081. The development server (`npm run dev:up`) runs its
own proxy, separate from the container's. To start the app and the proxy
separately instead, run `npm run start` and, in a second terminal,
`npm run server`. The proxy serves the health, translation and study-pack
endpoints.

The container image has no native speech recognition, ML Kit translation or
SQLite. Use a device development build for those.

## How local transcription works

- Local mode runs Whisper entirely in the browser through Transformers.js:
  on-device compute with no server and no API key, and the audio never leaves
  the device.
- The browser captures PCM through an `AudioContext` forced to 16 kHz,
  falling back to the device rate with decimation when the browser ignores
  the request. Echo cancellation, noise suppression and automatic gain
  control are on.
- A 5 s buffer whose RMS is below the silence gate is skipped.
- Transcription runs with `no_repeat_ngram_size: 3`, repeated phrases are
  collapsed, and Chinese sessions pass a Simplified-Chinese `initial_prompt`.
- Speed follows the hardware: a PC transcribes comfortably, while phones are
  slower, especially iPhone/Safari, where WebGPU and WASM are more
  constrained. Cloud AI, which runs on the proxy and the provider API, is the
  recommended path for phone demos.
