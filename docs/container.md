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
- The web app is built with `EXPO_PUBLIC_MOCK_MODE=true`, so the UI replays
  recorded fixtures and needs no microphone, ASR or provider key.
- `WEB_ROOT=/app/web`, `PORT=8080`, `STUB_MODE=true`, `NODE_ENV=production`.

## What does not run

The mobile app cannot run in a container. In particular this image has no:

- microphone or audio capture;
- Apple Speech / sherpa-onnx on-device ASR;
- ML Kit on-device translation;
- native SQLite, sharing, or other Expo native modules.

Those paths require an Expo development build on a supported device. Build the
Android app with `npm run build:android` or the iOS app with
`npm run build:ios:cloud`; see the root README.

The web demo is useful for checking the UI shell, the demo replay, the study
pack screens, and the proxy contract. It does not prove native behavior.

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

Measured on this machine after `podman build` succeeded (`BUILD_EXIT=0`):

```text
$ podman images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep bingyan-recordit
localhost/bingyan-recordit:distroless 152 MB

$ curl -fsS http://localhost:18080/health
{"ok":true,"mode":"stub"}

$ curl -fsS -o /dev/null -w "%{http_code} %{content_type}\n" http://localhost:18080/tools
200 text/html; charset=utf-8
```

`GET /` returns the exported `index.html` (`<!doctype html>`, title
"Two-Lane Live"), and the server logs `[server] listening on
http://localhost:8080 (mode: stub)`.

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
