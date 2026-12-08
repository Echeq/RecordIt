# Container image (web demo)

The `Containerfile` builds one distroless Podman image that serves the **Expo
web export** and the **companion proxy** on a single port. It is a demo and
review artifact, not a substitute for the mobile app.

## What runs in the image

- The static Expo web build (`expo export --platform web`) at `/app/web`,
  served by the Node process with SPA fallback: `/tools`, `/recordit/saved`
  and other client routes return `index.html`.
- The compiled companion proxy at `/app/server/server/main.js`, with the
  deterministic stub provider forced on:
  - `GET /health` → `{"ok":true,"mode":"stub"}`
  - `POST /v1/translate`
  - `POST /v1/study-pack`
- The web app is built with `EXPO_PUBLIC_MOCK_MODE=false`, so the browser uses
  the **real microphone** (`navigator.mediaDevices.getUserMedia` /
  `MediaRecorder`) and the browser **Web Speech** API
  (`SpeechRecognition` / `webkitSpeechRecognition`). No mock replay is wired
  into the container build.
- `WEB_ROOT=/app/web`, `PORT=8080`, `STUB_MODE=true`, `NODE_ENV=production`.

## Microphone needs HTTPS or localhost

Browsers expose the microphone only in a **secure context**: HTTPS or
`http://localhost` / `http://127.0.0.1`. On plain LAN HTTP such as
`http://192.168.1.9:8080` the browser blocks `getUserMedia`, and the app shows:

> Microphone requires HTTPS or localhost. Open the app over HTTPS (tunnel) or
> on localhost.

The static page, `/health` and the stub proxy still work over LAN HTTP; only
the microphone and Web Speech capture are blocked. To test recording on a
phone, terminate a tunnel in front of the local port and open the tunnel URL
instead:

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
tab and is gone on reload. Web Speech quality and availability depend on the
browser (Chrome-family is the reliable choice; Firefox/Safari support varies).

Those native paths require an Expo development build on a supported device.
Build the Android app with `npm run build:android` or the iOS app with
`npm run build:ios:cloud`; see the root README.

The web demo is useful for checking the UI shell, real browser capture, the
study pack screens, and the proxy contract. It does not prove native behavior.

## Translation and summary provider

The proxy runs with `STUB_MODE=true`, so `POST /v1/translate` and
`POST /v1/study-pack` return deterministic stub output even though the browser
sends real transcripts. To use a live provider, pass a key and disable stub
mode at run time:

```sh
podman run -d --name bingyan-host -p 8080:8080 \
  -e STUB_MODE=false -e OPENAI_API_KEY="$OPENAI_API_KEY" \
  bingyan-recordit:distroless
```

Keep the key in the server process only; never bake it into the image or expose
it as an `EXPO_PUBLIC_*` variable.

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
```

`GET /` returns the exported `index.html` (`<!doctype html>`, title
"Two-Lane Live"), and the server logs `[server] listening on
http://localhost:8080 (mode: stub)`.

The built bundle contains the real browser adapters. Copy the static export out
of an image without running it (distroless has no shell):

```sh
podman create --name tmp-inspect bingyan-recordit:distroless
podman cp tmp-inspect:/app/web ./tmp-web
grep -R "getUserMedia" -n ./tmp-web/_expo/static/js | head
grep -R "SpeechRecognition" -n ./tmp-web/_expo/static/js | head
podman rm tmp-inspect && rm -rf ./tmp-web
```

Both greps hit the web bundle: `getUserMedia` in the web recorder port and
`SpeechRecognition` in the Web Speech adapter.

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
