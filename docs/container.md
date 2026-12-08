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
  - `POST /v1/transcribe` (server-side Whisper; always live, needs a key)
- The web app is built with `EXPO_PUBLIC_MOCK_MODE=false`, so the browser uses
  the **real microphone** (`navigator.mediaDevices.getUserMedia` /
  `MediaRecorder`). In the default **Local mode**, transcription runs
  **in the browser** with Whisper (Transformers.js): on-device compute, no API
  key, and no audio upload — the model is the only download (~40-100 MB, once,
  then cached by the browser). In **Cloud mode**, each 5 s WebM/Opus segment is
  posted to the companion proxy for server-side transcription. No mock replay
  or browser Web Speech API is wired into the container build.
- `WEB_ROOT=/app/web`, `PORT=8080`, `STUB_MODE=true`, `NODE_ENV=production`.

## Microphone needs HTTPS or localhost

Browsers expose the microphone only in a **secure context**: HTTPS or
`http://localhost` / `http://127.0.0.1`. On plain LAN HTTP such as
`http://192.168.1.9:8080` the browser blocks `getUserMedia`, and the app shows:

> Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or
> on localhost.

The static page, `/health` and the proxy still work over LAN HTTP; only the
microphone (and therefore recording and transcription) is blocked. To test
recording on a phone, terminate a tunnel in front of the local port and open
the tunnel URL instead:

```sh
cloudflared tunnel --url http://localhost:8080
# or
ngrok http 8080
```

The tunnel gives the page an HTTPS origin, so the browser permits the
microphone prompt. Use the `https://…` URL the tunnel prints, not the LAN IP.

## What does not run

The native mobile app cannot run in a container. In particular this image has
no:

- Apple Speech / sherpa-onnx on-device ASR;
- ML Kit on-device translation;
- native SQLite, sharing, or other Expo native modules.

The browser path uses in-memory repositories, so a session lives only for the
tab and is gone on reload. Transcription quality and latency depend on the
configured Whisper model and the provider round trip, not on the browser's
speech service; Chrome-family browsers are still the reliable choice for
`MediaRecorder`.

Those native paths require an Expo development build on a supported device.
Build the Android app with `npm run build:android` or the iOS app with
`npm run build:ios:cloud`; see the root README.

The web demo is useful for checking the UI shell, real browser capture, the
study pack screens, and the proxy contract. It does not prove native behavior.

## Translation and summary provider

Open **RecordIt → Settings → AI API** in the web demo to configure the
provider at runtime: paste an API key, optionally change the base URL, chat
model and transcription model, then press **Save**. The browser posts to the
proxy's `POST /v1/settings`, so no `-e OPENAI_API_KEY` is needed and the key is
never returned to the client. **Clear** deletes it with `DELETE /v1/settings`.

- The container keeps the key **in memory only**, so restarting it clears the
  key. Reload the page after a restart to push a remembered key again.
- **Remember on this device** is optional and stores the key in this browser's
  `localStorage`; with it off the key lives only in memory for the current tab.
- Use `localhost` or HTTPS and never expose the proxy publicly: anyone who can
  reach it could use the configured key.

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

## Local Whisper (in-browser, default)

In Local mode the web build loads Transformers.js from its CDN at first start,
downloads the Whisper model once (~40-100 MB; the browser caches it, so later
sessions start offline-ready), and transcribes microphone PCM entirely on the
device — 5 s buffers, one at a time. No audio is uploaded, and `POST
/v1/transcribe` with its API key is only needed when the user picks Cloud
mode. The microphone still requires **HTTPS or localhost** exactly as above.

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_WEB_WHISPER_MODEL` | `Xenova/whisper-base` | Whisper model id the in-browser pipeline builds (q8 weights). Read at runtime. |
| `EXPO_PUBLIC_TRANSFORMERS_CDN` | `https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1` | Origin the Transformers.js engine is fetched from at first start. The default is pinned in code (`DEFAULT_TRANSFORMERS_CDN`, Transformers.js 3.8.1); the adapter's `cdnUrl` option takes precedence. |

If the CDN cannot be reached within 20 s, starting a session fails with
`Could not load the local Whisper engine (CDN). Check your connection.` and no
microphone is opened.

## Server transcription

The web build records with `MediaRecorder` in **5 s segments** and posts each
closed segment to `POST /v1/transcribe` with `content-type: audio/webm`,
`x-language: zh` or `en`, and `x-consent: true`. The proxy owns the provider
key and calls the OpenAI-compatible audio transcription endpoint; the browser
never sees a secret. Segments are transcribed in recording order and have no
interim text, so a final transcript row appears after each segment round trip,
typically about **5-8 s** from the start of that segment.

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | empty | Optional startup key for server transcription; also enables live translation and study packs when `STUB_MODE=false`. Settings → AI API is the runtime alternative. |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Speech-to-text model used by `/v1/transcribe`. |
| `STUB_MODE` | `false` in the server, `true` in the image | Set to `false` together with a key for real translation and study packs. Stub mode never enables transcription. |

Each uploaded segment is limited to **10 MB**; larger bodies are rejected by
the proxy before any provider call. Without a key configured in Settings or
via `OPENAI_API_KEY`, `POST /v1/transcribe` returns **503** with a typed error
instead of a transcript:

```sh
curl -s -o /tmp/tr.json -w "%{http_code}\n" \
  -X POST http://127.0.0.1:8080/v1/transcribe \
  -H "content-type: audio/webm" -H "x-language: zh" -H "x-consent: true" \
  --data-binary "dummy"
# 503
cat /tmp/tr.json
# {"error":{"code":"transcription_unavailable","message":"Server transcription requires an API key. Set it in the proxy settings."}}
```

To enable server transcription, pass a key at run time (never bake it into the
image or an `EXPO_PUBLIC_*` variable):

```sh
podman run -d --name bingyan-host -p 8080:8080 \
  -e OPENAI_API_KEY="$OPENAI_API_KEY" \
  -e STUB_MODE=false \
  bingyan-recordit:distroless
```

`STUB_MODE=false` is only needed for real translation and study packs;
transcription itself reads `OPENAI_API_KEY` directly. The current host can
stay running without a key (`/health` still reports stub mode) until the key
is supplied.

**Privacy:** each audio segment leaves the browser to the proxy container and
then to the transcription provider. Record only with participant consent, and
treat the proxy host as part of the processing boundary. Keep the key in the
server process; it is never returned to the client or logged.

## Build and run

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
localhost/bingyan-recordit:distroless 152 MB

$ curl -fsS http://127.0.0.1:8080/health
{"ok":true,"mode":"stub"}
$ curl -fsS http://192.168.1.9:8080/health
{"ok":true,"mode":"stub"}

$ curl -fsS -o /dev/null -w "%{http_code} %{content_type}\n" http://192.168.1.9:8080/tools
200 text/html; charset=utf-8

$ podman inspect --format '{{.State.Health.Status}}' bingyan-host
healthy

$ curl -s -o /tmp/tr.json -w "%{http_code}\n" \
    -X POST http://127.0.0.1:8080/v1/transcribe \
    -H "content-type: audio/webm" -H "x-language: zh" -H "x-consent: true" \
    --data-binary "dummy"
503
$ cat /tmp/tr.json
{"error":{"code":"transcription_unavailable","message":"Server transcription requires an API key. Set it in the proxy settings."}}
```

`GET /` returns the exported `index.html` (`<!doctype html>`, title
"Two-Lane Live"), and the server logs `[server] listening on
http://localhost:8080 (mode: stub)`.

The built bundle contains the real browser adapters. Copy the static export out
of an image without running it (distroless has no shell):

```sh
podman create --name tmp-inspect bingyan-recordit:distroless
podman cp tmp-inspect:/app/web ./tmp-web
grep -R "Local Whisper" -n ./tmp-web/_expo/static/js | head
grep -R "cdn.jsdelivr.net/npm/@huggingface/transformers" -n ./tmp-web/_expo/static/js | head
grep -R "Web server transcription" -n ./tmp-web/_expo/static/js | head
grep -R "x-consent" -n ./tmp-web/_expo/static/js | head
podman rm tmp-inspect && rm -rf ./tmp-web
```

The greps hit the web bundle: `Local Whisper` is the default web ASR label,
the transformers CDN URL proves the engine is loaded at runtime from jsDelivr,
`Web server transcription (Whisper)` is the cloud-mode label, and `x-consent`
appears in the `/v1/transcribe` upload adapter. `getUserMedia` remains in the
web recorder port.

## Image size

The runtime stage is `gcr.io/distroless/nodejs22-debian12:nonroot` plus the web
export and compiled server. The measured uncompressed size is **152 MB**,
matching the expected 110-160 MB range; the distroless layer itself is a large
part of it. There is no `node_modules` in the runtime stage and no npm binary.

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
- The build context excludes `node_modules`, `dist`, `server-build`, `.git`,
  native folders, logs and every `.env*` file except `.env.example`; see
  `.containerignore`. No secrets enter the image.
- Podman cannot run the native mobile app; that limitation is inherent, not a
  configuration issue.

## Rebuilding the server only

The server can be compiled and run outside a container:

```sh
npm run server:build
PORT=8787 STUB_MODE=true node server-build/server/main.js
curl -fsS http://localhost:8787/health
```
