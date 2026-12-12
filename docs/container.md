# Container image (web demo)

The `Containerfile` builds one distroless Podman image that serves the **Expo
web export** and the **companion proxy** on a single port. It is a demo and
review artifact, not a substitute for the mobile app.

## What runs in the image

- The static Expo web build (`expo export --platform web`) at `/app/web`,
  served by the Node process with SPA fallback: `/tools`, `/recordit/saved`
  and other client routes return `index.html`.
- The compiled companion proxy at `/app/server/server/main.js`:
  - `GET /health` → `{"ok":true,"mode":"stub"}`
  - `POST /v1/translate` and `POST /v1/study-pack` (deterministic stub by
    default)
  - `POST /v1/transcribe` (Alibaba Cloud Qwen3-ASR server transcription;
    always live, needs a key)
- The web app is built with `EXPO_PUBLIC_MOCK_MODE=false`, so the browser uses
  the **real microphone** (`navigator.mediaDevices.getUserMedia`; audio is
  captured as 16 kHz mono 16-bit PCM through an `AudioWorklet`). In the default
  **Local mode**, transcription runs
  **in the browser** with Whisper (Transformers.js): on-device compute, no API
  key, and no audio upload — the engine bundle, **both** Whisper models and the
  ONNX Runtime WASM binaries are **vendored into the image** (see
  [Self-hosted Whisper vendor](#self-hosted-whisper-vendor)), so first use
  needs no CDN and no Hugging Face download. The two models are the Balanced
  `Xenova/whisper-base` and the Accurate `Xenova/whisper-small`; see
  [local-models.md](local-models.md) for the trade-offs. In **Cloud mode**, each
  5 s PCM buffer (2 s with the realtime model) is posted to the companion proxy
  for server-side transcription. No mock replay or browser Web Speech API is
  wired into the container build.
- `WEB_ROOT=/app/web`, `PORT=8080`, `STUB_MODE=true`, `NODE_ENV=production`;
  `SETTINGS_TOKEN` is optional and generated at startup when unset.

## Microphone needs HTTPS or localhost

Browsers expose the microphone only in a **secure context**: HTTPS or
`http://localhost` / `http://127.0.0.1`. On plain LAN HTTP such as
`http://192.168.1.9:8080` the browser blocks `getUserMedia`, and the app shows:

> Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or
> on localhost.

The static page, `/health` and the proxy still work over LAN HTTP; only the
microphone (and therefore recording and transcription) is blocked. To test
recording on a phone, terminate an HTTPS tunnel in front of the local port and
open the tunnel URL instead.

Install a tunnel tool: `brew install cloudflared` on macOS,
`winget install Cloudflare.cloudflared` on Windows, or download it from
Cloudflare's website on Linux; on Omarchy run `omarchy pkg add cloudflared`.
Then run `cloudflared tunnel --url http://localhost:8080` and open the printed
`https://…` address. `ngrok http 8080` works as an alternative.

```sh
cloudflared tunnel --url http://localhost:8080
```

The tunnel gives the page an HTTPS origin, so the browser permits the
microphone prompt. A `cloudflared` address ends in `…trycloudflare.com`: no
same-Wi-Fi network is required and no firewall change is needed (UFW is not
involved, because the tunnel is an outbound connection). A phone that opens
`http://<lan-ip>:8080` loads the UI but the mic prompt never appears.

## What does not run

The native mobile app cannot run in a container. In particular this image has
no:

- Apple Speech / sherpa-onnx on-device ASR;
- ML Kit on-device translation;
- native SQLite, sharing, or other Expo native modules.

The browser path keeps its repositories in memory and writes a snapshot of
them through to IndexedDB, so a saved session survives a reload; without
IndexedDB a session lives only for the tab. Jobs are not stored, and a pack
from demo replay stays in memory only. Transcription quality and latency
depend on the configured model (local Whisper or Qwen3-ASR) and the provider
round trip, not on the browser's speech service; Chrome-family browsers are
still the reliable choice for `getUserMedia` and `AudioWorklet` capture. Brave
(Chromium), Google Chrome and Chromium on Windows desktop, and Brave (Chromium)
on Linux desktop, have been tested — see
[browsers.md](browsers.md) for the tested surface, the untested list and the
checklist to promote a browser.

Those native paths require an Expo development build on a supported device.
Build the Android app with `npm run build:android` or the iOS app with
`npm run build:ios:cloud`; see the root README.

The web demo is useful for checking the UI shell, real browser capture, the
study pack screens, and the proxy contract. It does not prove native behavior.

## Translation and summary provider

RecordIt → Settings has **two independent credential cards**. **Translation +
Study Pack → API** configures the chat provider: pick the provider pill
(**OpenAI**, **DeepSeek**, **PPIO** or **Generic (custom URL)**), paste a chat
API key and the admin token, then press **Save**. The base URL and default chat
model are filled automatically, and the model tabs show the exact model id.
Each card keeps its base URL under an **Advanced** toggle, collapsed by default.
**Voice → Transcription → API** configures server transcription with a single
provider pill, **Alibaba Cloud Bailian**, its own **Alibaba Cloud API key**,
**Transcription model** (Qwen3-ASR, `qwen3-asr-flash` by default) and **Admin
token**, independent of the chat provider; see
[Transcription key](ai-setup.md#transcription-key).

The **PPIO** pill auto-fills the OpenAI-compatible base URL
`https://api.ppio.com/openai/v1` (the proxy appends `/chat/completions`, so the
full endpoint is `https://api.ppio.com/openai/v1/chat/completions`) and offers
three chat models. Prices are CNY per million tokens (Mt) from the PPIO
pricing page (Dec 2026):

| Model id | Input | Output |
| --- | --- | --- |
| `zai-org/autoglm-phone-9b-multilingual` | ¥0.25/Mt | ¥1/Mt |
| `tencent/hy4-flash` | ¥0.5/Mt | ¥2/Mt |
| `zai-org/glm-5.3-flash` | ¥0.8/Mt | ¥2.8/Mt |

Stored `.../openai` and legacy `https://api.ppinfra.com/v3/openai` values are
normalized to `https://api.ppio.com/openai/v1` on load.

The browser posts to the proxy's `POST /v1/settings`, so no
`-e OPENAI_API_KEY` is needed and the keys are never returned to the client.
**Clear** on the chat card deletes the chat key with `DELETE /v1/settings`.

`POST /v1/settings` accepts partial updates: omitting `apiKey` keeps the
current chat credentials, so the ASR card sends only `transcriptionApiKey`,
`transcriptionBaseUrl`, `transcriptionApi` and `transcribeModel`; clearing the
ASR key sends `transcriptionApiKey: ""`. A body with neither `apiKey` nor a
transcription field is a `400 invalid_credentials`.

`POST /v1/settings` accepts the transcription credentials as separate fields,
`transcriptionApiKey`, `transcriptionBaseUrl` and `transcriptionApi`
(`"openai"` or `"qwen-asr"`; the app's Settings card sends `"qwen-asr"`),
alongside `apiKey`, `baseUrl`, `chatModel`, `transcribeModel` and `provider`.
`GET /v1/settings` returns the status projection with a nested transcription
summary, the selected `transcriptionApi` and no key. The example pairs an
OpenAI chat provider with the card's default, Alibaba Cloud Qwen3-ASR:

```json
{
  "configured": true,
  "baseUrl": "https://api.openai.com/v1",
  "chatModel": "gpt-4o-mini",
  "transcribeModel": "qwen3-asr-flash",
  "provider": "openai",
  "source": "runtime",
  "transcription": { "configured": true, "baseUrl": "https://dashscope.aliyuncs.com/api/v1" },
  "transcriptionApi": "qwen-asr"
}
```

Both keys stay in memory only and are never returned; an empty
`transcriptionApiKey` falls back to the chat key so an existing OpenAI-only
setup keeps working.

### Verify saved credentials with `POST /v1/settings/test`

Each card's **Test connection** button calls `POST /v1/settings/test` with a
tiny JSON body:

```json
{ "target": "chat" }
```

`target` is `chat` for the **Translation + Study Pack** card or
`transcription` for the ASR API card; any other value is a `400
validation_error`. The request requires the same `x-settings-token` admin
header as `POST /v1/settings`, so a missing or wrong token is `401
settings_locked`. The endpoint uses the *saved* credentials, not the current
form draft, so save the card first.

- **Chat** sends one `chat/completions` request with a single `ping` message
  and `max_tokens: 1`, using the saved chat key, base URL and model.
- **Transcription** sends a **0.25 s silent clip** generated in memory with
  the saved model: a WAV data URI to Alibaba Cloud Qwen3-ASR (`qwen3-asr-flash`),
  silent PCM over the realtime WebSocket (`qwen3-asr-flash-realtime`), or a
  silent WAV to `${baseUrl}/audio/transcriptions` for the OpenAI-compatible
  service. The silent probe verifies the transcription key, base URL and model
  without uploading real audio; some endpoints reject a zero-byte upload, which
  is why it sends silence rather than an empty file.

A successful probe returns the status projection and **never the key**:

```json
{
  "ok": true,
  "detail": "Chat model responded.",
  "model": "gpt-4o-mini",
  "baseUrl": "https://api.openai.com/v1"
}
```

The transcription probe returns `"detail": "Transcription endpoint
responded."` with the transcription model and base URL. Both probes stop after
**10 seconds**; a transport failure or timeout is a `502` (`provider_timeout`
or `provider_unavailable`). A provider rejection such as an invalid key, a wrong
base URL or an unknown model is also a `502`:

```json
{ "error": { "code": "provider_error", "message": "Invalid API key for this project." } }
```

The provider's message is capped at 300 characters and any accidental key echo
is replaced with `[redacted]`. Missing credentials return `503`
(`provider_not_configured` for chat, `transcription_unavailable` for
transcription). No response, log or request body contains an API key.

Changing either card requires the **Admin token** field in that card. The
token lives in this tab's `sessionStorage` only (never `localStorage`) and is
sent as `x-settings-token`. `GET /v1/settings` stays public because it only
returns the status projection, never a key. Without a valid token,
`POST`/`DELETE /v1/settings` return:

```json
{"error":{"code":"settings_locked","message":"Settings are locked. Enter the admin token from the proxy logs (Settings → AI API → Admin token)."}}
```

- The container keeps both keys **in memory only**, so restarting it clears
  them. Reload the page after a restart to push remembered keys again.
- **Remember on this device** is optional and stores a key in this browser's
  `localStorage`; with it off the key lives only in memory for the current tab.
- Use `localhost` or HTTPS and never expose the proxy publicly: anyone who can
  reach it could use the configured keys.

The proxy runs with `STUB_MODE=true` by default, so `POST /v1/translate` and
`POST /v1/study-pack` return deterministic stub output even though the browser
sends real transcripts. You can still start it with a key from the environment
and disable stub mode at run time instead:

```sh
podman run -d --name bingyan-host -p 8080:8080 \
  -e STUB_MODE=false -e OPENAI_API_KEY="$OPENAI_API_KEY" \
  bingyan-recordit:distroless
```

Keep a key passed this way in the server process only; never bake it into the
image or expose it as an `EXPO_PUBLIC_*` variable.

## Settings admin token

Credential-changing calls are locked behind an admin token:

| Method | Path | Auth |
| --- | --- | --- |
| `GET` | `/v1/settings` | public (status only, never the key) |
| `POST` | `/v1/settings` | `x-settings-token: <token>` required |
| `DELETE` | `/v1/settings` | `x-settings-token: <token>` required |
| `POST` | `/v1/settings/test` | `x-settings-token: <token>` required |

`SETTINGS_TOKEN` is optional. When it is unset, the proxy generates an
8-character alphanumeric token at startup and logs it **once**:

```text
[server] settings token: 7KQ9M2XA
```

Read it from the running container and paste it into the **Admin token** field
of either API card (the field is secure and stored in that tab's
`sessionStorage`):

```sh
podman logs bingyan-host | grep "settings token"
```

When `SETTINGS_TOKEN` is set, the log contains `[server] SETTINGS_TOKEN is set`
instead and the token is never echoed. Enter the same value in the Admin token
field.

```sh
podman run -d --name bingyan-host -p 8080:8080 \
  -e SETTINGS_TOKEN="$SETTINGS_TOKEN" \
  bingyan-recordit:distroless
```

Without the header (or with a wrong one) `POST`/`DELETE` return **401** with
code `settings_locked`; `GET` remains open so the UI can show status:

```sh
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -H "content-type: application/json" -d '{"provider":"openai"}' \
  http://localhost:8080/v1/settings
# 401

curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -H "content-type: application/json" -H "x-settings-token: 7KQ9M2XA" \
  -d '{"apiKey":"sk-...","provider":"openai"}' \
  http://localhost:8080/v1/settings
# 200
```

CORS allows `x-settings-token`, so the browser Settings screen can send it.

**Security note:** exposing the demo through an HTTPS tunnel no longer lets
anyone change the provider key. Translation, study packs, transcription and the
public settings status still work over the tunnel, but a visitor without the
admin token cannot overwrite or clear the key. Treat the token like a password;
it is only printed in the container logs.

## Pipeline matrix (ASR group × translation group)

RecordIt → Settings has **two independent pipeline groups**, so where ASR runs
and where translation and study packs run are chosen separately:

1. **Voice → Transcription**: **Local** runs in-browser Whisper
   (Transformers.js, in-page, no key); **API** posts PCM buffers to the proxy's
   `POST /v1/transcribe` (5 s by default, 2 s with the realtime model).
2. **Translation + Study Pack**: **Local** uses on-device ML Kit and the local
   extractive pack (native only — a browser has no ML Kit); **API** calls the
   configured provider's chat endpoint through the proxy.

| ASR group | Translation + pack group | Where ASR runs | Where translation / pack runs |
| --- | --- | --- | --- |
| Local | Local | In-browser Whisper (Transformers.js, in-page) | On-device ML Kit + local extractive pack (native only) |
| Local | API | In-browser Whisper (Transformers.js, in-page) | Proxy + provider chat API |
| API | Local | Cloud transcription through the proxy (`POST /v1/transcribe`) | On-device ML Kit + local extractive pack (native only) |
| API | API | Cloud transcription through the proxy (`POST /v1/transcribe`) | Proxy + provider chat API |

API transcription uses the **separate credentials from the ASR API card**
(Voice → Transcription → API): its own Alibaba Cloud API key, base URL and
Qwen3-ASR transcription model, independent of the chat provider. The chat
provider pill controls translation and study packs only; `openai` and
`generic` both serve chat completions, and a DeepSeek or PPIO chat key can be
paired with an Alibaba Cloud transcription key. Local ASR paired with API
translation shows the ASR label "Local Whisper (on-device) (translation via
API)" so users know the audio stays local while transcript text leaves the
device.

The ASR API card offers these Alibaba Cloud Qwen3-ASR models, billed to the
Alibaba Cloud key (see [Transcription key](ai-setup.md#transcription-key) for
setup and prices); Local stays free and on-device:

| API transcription model | Notes |
| --- | --- |
| `qwen3-asr-flash` (default) | Each 5-second buffer is sent as one request |
| `qwen3-asr-flash-realtime` | The realtime service; the app sends 2-second buffers so rows appear sooner |
| Custom | Another model id that Alibaba Cloud Bailian accepts |

The card fills in the base URL `https://dashscope.aliyuncs.com/api/v1`
automatically. Because transcription has its own credentials, any chat
provider (OpenAI, DeepSeek, PPIO or Generic) can be combined with API
transcription.

The card offers the two Alibaba Cloud Qwen3-ASR models: `qwen3-asr-flash` for
HTTP requests and `qwen3-asr-flash-realtime` for the WebSocket session. For
advanced users the proxy also still accepts an OpenAI-compatible transcription
service at `/audio/transcriptions`, configured only with the `OPENAI_*`
environment variables or a direct `POST /v1/settings` that sends
`transcriptionApi: "openai"`; it is not offered in the card.

## Local Whisper (in-browser, default)

In Local mode the web build transcribes microphone PCM entirely on the device —
5 s buffers, one at a time — using Whisper through Transformers.js. The engine
bundle, both Whisper models and the ONNX Runtime WASM binaries ship **inside the
image**
at `/app/web/vendor`, so the browser fetches everything from the container's
own origin: no CDN, no Hugging Face, no key, and instant first use. No audio is
uploaded, and `POST /v1/transcribe` with its API key is only needed when the
user picks Cloud mode. The microphone still requires **HTTPS or localhost**
exactly as above.

Capture runs through an `AudioContext` forced to 16 kHz, falling back to the
device rate with decimation when the browser ignores the request, with echo
cancellation, noise suppression and automatic gain control enabled. A buffer
whose RMS is below the silence gate is skipped, inference runs with
`no_repeat_ngram_size: 3` and repeated phrases are collapsed, and Chinese
sessions pass a Simplified-Chinese `initial_prompt`. ONNX Runtime runs in proxy
(worker) mode with one thread unless the page is cross-origin isolated, and a
WebGPU attempt that fails is retried on WASM with a freshly imported engine.

**Model switching:** the image vendors **both** `Xenova/whisper-base`
(Balanced, ~50 MB q8) and `Xenova/whisper-small` (Accurate, ~250 MB q8). The
user picks one in **RecordIt → Settings → Local model**; the choice is
device-scoped and applies to the next recording. The selection is a
client-side preference, so no rebuild is needed to switch. To change what is
vendored, set the `WHISPER_MODEL_IDS` build arg; the default is both models,
and trimming it to one reduces `build/vendor` and the image. A trimmed image
still lets the user pick the missing model, but that session fails at startup
with `Local Whisper engine is missing vendor model files on this origin.`
`EXPO_PUBLIC_WEB_WHISPER_MODEL` sets the runtime default when no per-device
choice is passed. See [local-models.md](local-models.md) for the full
comparison.

## Self-hosted Whisper vendor

The builder stage runs `npm run web:vendor` after the export. The script
(`scripts/fetch-web-whisper.mjs`) downloads the pinned Transformers.js engine
bundle, the ONNX Runtime WASM binaries and every model id listed in
`WHISPER_MODEL_IDS` from Hugging Face, and writes them into `build/vendor`; the
runtime stage copies that directory to `/app/web/vendor`, so the server serves
it same-origin at `/vendor/*`:

```text
/vendor/transformers.min.js                                  # engine (root)
/vendor/dist/ort-wasm-simd-threaded*.wasm|.mjs               # ORT wasm
/vendor/models/<model-id>/config.json                        # model files
/vendor/models/<model-id>/onnx/*_quantized.onnx
/vendor/manifest.json                                        # fetched-file manifest
```

| Build arg | Default | Purpose |
| --- | --- | --- |
| `WHISPER_MODEL_IDS` | `Xenova/whisper-base,Xenova/whisper-small` | Comma-separated Whisper model ids vendored into the image (q8 weights). The default ships both sizes so the Settings selector works offline; trim it to one id to reduce the image. |
| `WHISPER_MODEL_ID` | `Xenova/whisper-base` | Legacy single-model id, used only when `WHISPER_MODEL_IDS` is unset. Must match the client's default `EXPO_PUBLIC_WEB_WHISPER_MODEL`. |
| `HF_ENDPOINT` | `https://huggingface.co` | Hugging Face endpoint the build fetches the model from. Set `https://hf-mirror.com` where huggingface.co is blocked. |

```sh
podman build --format docker -f Containerfile \
  --build-arg WHISPER_MODEL_IDS=Xenova/whisper-base,Xenova/whisper-small \
  --build-arg HF_ENDPOINT=https://hf-mirror.com \
  -t bingyan-recordit:distroless .
```

At runtime the loader tries engine sources in order: an explicit
`cdnUrl` option, then the `EXPO_PUBLIC_TRANSFORMERS_CDN` env override (when
set), then the same-origin `/vendor/transformers.min.js`, then the pinned
jsDelivr and unpkg CDNs. After the engine loads, the adapter points
`transformers.env` at the vendored paths (`localModelPath=/vendor/models/`,
`wasmPaths=/vendor/dist/`, remote models disabled), so model and WASM traffic
never leave the origin. With the vendor files present, an offline browser
(after the page and assets are cached) can transcribe without touching any
public host; only the initial page load needs the container itself.

**Offline note:** the image needs network access only *while building* (npm
registry, Hugging Face or its mirror). The runtime container needs no CDN and
no Hugging Face access for Local mode — check the vendor files are served:

```sh
curl -fsS -o /dev/null -w "%{http_code}\n" http://localhost:8080/vendor/transformers.min.js
# 200
curl -fsS -o /dev/null -w "%{http_code}\n" \
  http://localhost:8080/vendor/models/Xenova/whisper-base/config.json
# 200
curl -fsS -o /dev/null -w "%{http_code}\n" \
  http://localhost:8080/vendor/dist/ort-wasm-simd-threaded.wasm
# 200
```

If the model files are missing on the origin (build without `web:vendor`,
wrong model id, or a stripped image), starting a session fails with
`Local Whisper engine is missing vendor model files on this origin.` and no
microphone is opened; if no engine source loads, the error is
`Could not load the local Whisper engine. Tried: <urls>`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_WEB_WHISPER_MODEL` | `Xenova/whisper-base` | Default Whisper model id the in-browser pipeline builds (q8 weights). The Settings local-model choice passes an explicit id and overrides this default. Must be one of the vendored ids in `WHISPER_MODEL_IDS`. |
| `EXPO_PUBLIC_TRANSFORMERS_CDN` | empty | Optional override inserted ahead of the vendored engine in the loader order. Empty keeps the same-origin `/vendor/transformers.min.js` first among the defaults. |

## Server transcription

The web client captures audio with an AudioWorklet as **16 kHz mono 16-bit
PCM** and posts each **5 s buffer** to `POST /v1/transcribe` with
`content-type: audio/pcm;rate=16000`, `x-language: zh` or `en`, and
`x-consent: true`. The proxy owns the provider key and transcribes with
Alibaba Cloud Qwen3-ASR: `qwen3-asr-flash` over HTTP or
`qwen3-asr-flash-realtime` over a WebSocket. Choose the model, the DashScope
base URL and the separate ASR key in Settings → **Voice → Transcription →
API**; the browser never sees a secret. Buffers are transcribed in recording
order with no interim text, so a transcript row appears after each round trip,
typically **5-8 s** after that buffer closes. The realtime model uses **2 s
buffers** so rows appear sooner, while each finalized row still feeds
translation and the study pack unchanged. On **Stop**, the adapter flushes the
current buffer and waits up to **12 s** for the final upload; the live-session
hook allows **15 s**. The study pack then waits for pending segment writes and,
if it still sees none, retries once after **1.2 s**.

| Model | Transport | Endpoint |
| --- | --- | --- |
| `qwen3-asr-flash` | HTTP | `https://dashscope.aliyuncs.com/api/v1` (native) or any host ending `/compatible-mode/v1` |
| `qwen3-asr-flash-realtime` | WebSocket | `wss://<host>/api-ws/v1/realtime` |

`OPENAI_API_KEY` and `OPENAI_TRANSCRIBE_MODEL` are legacy server-environment
settings for an OpenAI-compatible transcription service. The Settings card no
longer offers that provider, so use them only for a scripted or headless setup.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | empty | Legacy startup key for the OpenAI-compatible transcription service; also enables live translation and study packs when `STUB_MODE=false`. Settings → AI API is the runtime alternative. |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Legacy speech-to-text model used by `/v1/transcribe` for the OpenAI-compatible service. |
| `STUB_MODE` | `false` in the server, `true` in the image | Set to `false` together with a key for real translation and study packs. Stub mode never enables transcription. |

A request is limited to **10 MB**, and to **7 MB of raw PCM** for the
`qwen3-asr-flash` HTTP models; the proxy rejects larger bodies before any
provider call. The provider deadline is **20 s**. Without a saved key,
`POST /v1/transcribe` returns **503** with a typed error instead of a
transcript:

```sh
ffmpeg -i sample.wav -f s16le -ac 1 -ar 16000 /tmp/pcm.bin
curl -s -o /tmp/tr.json -w "%{http_code}\n" \
  -X POST http://127.0.0.1:8080/v1/transcribe \
  -H "content-type: audio/pcm;rate=16000" -H "x-language: zh" \
  -H "x-consent: true" --data-binary @/tmp/pcm.bin
# 503
cat /tmp/tr.json
# {"error":{"code":"transcription_unavailable","message":"Server transcription requires an API key. Set it in the proxy settings."}}
```

To run real transcription, save the DashScope key in Settings → **Voice →
Transcription → API**; no container variable is needed. The environment path
still works for a headless test, but it uses the OpenAI-compatible provider and
is not what the app offers:

```sh
podman run -d --name bingyan-host -p 8080:8080 \
  -e OPENAI_API_KEY="$OPENAI_API_KEY" \
  -e STUB_MODE=false \
  bingyan-recordit:distroless
```

`STUB_MODE=false` is only needed for real translation and study packs.
Transcription reads the saved ASR key (or, on the legacy path,
`OPENAI_API_KEY`) directly. The host can run without a key (`/health` still
reports stub mode) until a key is saved.

**Privacy:** each audio buffer leaves the browser to the proxy container and
then to the transcription provider. Record only with participant consent, and
treat the proxy host as part of the processing boundary. Keep the key in the
server process; it is never returned to the client or logged.

## Run the published image

The image is published as `ghcr.io/echeq/recordit` and is ready to run, with no
build. The package is public, so an anonymous pull works:

```sh
podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
```

It contains the web export, the companion proxy, the `study-pack` skill and
both Whisper models, serves port 8080 and keeps the `HEALTHCHECK`. The default
mode is stub: without a provider key, translation and study packs return
deterministic output, and the admin token appears in `podman logs` as
`[server] settings token: XXXXXXXX`.

The package publishes three tags: `latest`, `sha-<7>` for every publish and
`<version>` for each `v*` release. They are built and pushed by
[`.github/workflows/publish-image.yml`](../.github/workflows/publish-image.yml)
on GitHub Actions, on `workflow_dispatch` and on a push of a `v*` tag.

The image is **`linux/amd64` only**. On Apple Silicon add
`--platform linux/amd64` to the run command: Podman emulates the image, so it is
slower. Building from source is the alternative.

To update, pull the new image, remove the container and run it again:

```sh
podman pull ghcr.io/echeq/recordit:latest
podman rm -f bingyan-host
podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
```

## Build from source

Requirements: Podman, network access to Docker Hub (`node:22-bookworm-slim`)
and `gcr.io` (the distroless runtime), plus roughly 2 GB of free disk while
building.

```sh
npm run container:build
npm run container:run
```

Equivalent explicit commands:

```sh
podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
podman run --rm -p 8080:8080 bingyan-recordit:distroless
```

`--format docker` is required for Podman to keep the `HEALTHCHECK`; the
default OCI image format does not support it.

### Reproducibility

The build is pinned end to end so a clean rebuild fetches the same inputs:

- **Base images by digest.** `Containerfile` pulls
  `docker.io/library/node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb`
  and
  `gcr.io/distroless/nodejs22-debian12:nonroot@sha256:13593b7570658e8477de39e2f4a1dd25db2f836d68a0ba771251572d23bb4f8e`,
  not floating tags. Moving to new base images is a deliberate commit that
  updates both digests and re-tests the image.
- **Model revisions by commit.** `scripts/fetch-web-whisper.mjs` fetches
  `Xenova/whisper-base` at `64da57285918e20ea79ea5c88eed7197933abaa8` and
  `Xenova/whisper-small` at `2d67713f236afa48a18992566e7647f6ca848e13`
  instead of the moving `main` branch.
- **Checksums by lock file.** `scripts/web-vendor.lock.json` records the
  `size` and `sha256` of every vendored model file. The first run writes the
  lock; later runs verify each downloaded file and fail loudly on a size or
  hash mismatch (an unknown or extra file is also an error).
- **Endpoint fallback with retry.** The primary endpoint is `HF_ENDPOINT`
  (default `https://huggingface.co`). When a download fails, the script
  retries the same path against `https://hf-mirror.com`; each endpoint gets
  three attempts with 200 ms / 800 ms / 2000 ms exponential backoff before the
  final error.
- **Commit the lock when models change.** If a model id or pinned revision
  changes, re-run `npm run web:vendor` and commit the regenerated
  `scripts/web-vendor.lock.json` in the same change. Never hand-edit the lock.

The build context is likewise bounded by `.dockerignore`, which keeps
`node_modules`, `dist`, `build`, `server-build`, `.run`, `docs`, `product`,
native folders, logs and `.env*` files out of the image (see the Podman notes
below).

Then open <http://localhost:8080>. To run on another host port:

```sh
podman run --rm -p 18080:8080 bingyan-recordit:distroless
```

Check the proxy and the static export:

```sh
curl -fsS http://localhost:8080/health
# {"ok":true,"mode":"stub"}
curl -fsS http://localhost:8080/ | head
curl -fsS http://localhost:8080/tools | head   # SPA fallback, same index.html
```

## Verified run

Measured on this machine after `npm run container:build` succeeded
(`BUILD_EXIT=0`):

```text
$ podman images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep bingyan-recordit
localhost/bingyan-recordit:distroless 266 MB   # single-model build; the default two-model image is ~518 MB

$ curl -fsS http://127.0.0.1:8080/health
{"ok":true,"mode":"stub"}
$ curl -fsS http://192.168.1.9:8080/health
{"ok":true,"mode":"stub"}

$ curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/vendor/transformers.min.js
200
$ curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/vendor/models/Xenova/whisper-base/config.json
200
$ curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/vendor/dist/ort-wasm-simd-threaded.wasm
200
$ curl -fsS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/tools
200

$ podman inspect --format '{{.State.Health.Status}}' bingyan-host
healthy

$ curl -s -o /tmp/tr.json -w "%{http_code}\n" \
    -X POST http://127.0.0.1:8080/v1/transcribe \
    -H "content-type: audio/pcm;rate=16000" -H "x-language: zh" \
    -H "x-consent: true" --data-binary @/tmp/pcm.bin
503
$ cat /tmp/tr.json
{"error":{"code":"transcription_unavailable","message":"Server transcription requires an API key. Set it in the proxy settings."}}
```

`GET /` returns the exported `index.html` (`<!doctype html>`, title
"RecordIt"), and the server logs `[server] listening on
http://localhost:8080 (mode: stub)`.

The built bundle contains the real browser adapters. Copy the static export out
of an image without running it (distroless has no shell):

```sh
podman create --name tmp-inspect bingyan-recordit:distroless
podman cp tmp-inspect:/app/web ./tmp-web
grep -R "Local Whisper" -n ./tmp-web/_expo/static/js | head
grep -R "localModelPath" -n ./tmp-web/_expo/static/js | head
grep -R '"/vendor/' -n ./tmp-web/_expo/static/js | head
grep -R "Cloud transcription (Qwen3-ASR)" -n ./tmp-web/_expo/static/js | head
grep -R "x-consent" -n ./tmp-web/_expo/static/js | head
podman rm tmp-inspect && rm -rf ./tmp-web
```

The greps hit the web bundle: `Local Whisper` is the default web ASR label,
`localModelPath` and the `"/vendor/…"` literals prove the engine and model are
pinned to the image's own origin (the loader still lists the public CDNs as
last-resort fallbacks), `Cloud transcription (Qwen3-ASR)` is the cloud-mode
label, and `x-consent` appears in the `/v1/transcribe` upload adapter.
`getUserMedia` remains in the web recorder port.

## Image size

The runtime stage is `gcr.io/distroless/nodejs22-debian12:nonroot` plus the web
export, the compiled server and the vendored Whisper engine + **two models**
(about 350 MB in `build/vendor`). With both models the uncompressed image is
about **518 MB**; the distroless layer and the vendored models are the large
parts. Building with `WHISPER_MODEL_IDS` trimmed to one model removes roughly
200 MB. There is no `node_modules` in the runtime stage and no npm binary.

## Healthcheck

The image declares:

```text
HEALTHCHECK CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
```

Distroless has no shell, so the exec form is required. Podman's default OCI
image format drops `HEALTHCHECK`, so build through `npm run container:build`
(which adds `--format docker`) if you want `podman inspect` to report health.
An image built without that flag still serves correctly but has no health
entry; `podman inspect --format '{{.State.Health.Status}}'` then fails with a
nil-pointer error instead of printing `healthy`. When the healthcheck is
present, inspect it with:

```sh
podman inspect --format '{{.State.Health.Status}}' bingyan-distroless
```

## Podman notes

- Podman is rootless by default; no privileged flags are needed because the
  server only binds port 8080 inside the container.
- Podman defaults to the OCI image format, which drops `HEALTHCHECK`. The npm
  script passes `--format docker` so the healthcheck is preserved.
- `gcr.io` can be slow or blocked on some networks. If the pull fails, the
  build stops with the registry error; change the `FROM` line deliberately
  rather than switching base images silently.
- The build context excludes `node_modules`, `dist`, `build`, `server-build`,
  `.run`, `docs`, `product`, `.git`, native folders, logs and every `.env*`
  file except `.env.example`; see `.dockerignore`. No secrets enter the image.
- Podman cannot run the native mobile app; that limitation is inherent, not a
  configuration issue.

## Rebuilding the server only

The server can be compiled and run outside a container:

```sh
npm run server:build
PORT=8787 STUB_MODE=true node server-build/server/main.js
curl -fsS http://localhost:8787/health
```
