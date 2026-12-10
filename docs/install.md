# Installation and start guide

This guide takes a fresh machine to a running RecordIt demo: the web app
and its local companion proxy. It covers the container path (best for a demo)
and the development path (for editing the code), then the first-run AI setup,
phone testing, verification and troubleshooting.

## What you get

- A **web app** served by a local proxy on one port. It records a lecture from
  the browser microphone, shows a live Chinese transcript with one English or
  Spanish lane, and opens the study-pack screen (pack generation from a live
  recording is not wired yet; the Demo replay produces a pack).
- **Local Whisper in the browser** for transcription: free, no API key, and no
  audio upload. Both Balanced and Accurate models ship inside the image.
- **Cloud AI** for translation and study packs through a provider you configure
  (PPIO, DeepSeek, OpenAI or a Generic OpenAI-compatible endpoint). Cloud AI is
  the recommended path for phone demos.
- Runs on **Linux or macOS** with **Podman**. No database, no account and no
  external service is needed for the local-only demo.

Two modes are supported:

| Mode | Best for | Needs |
| --- | --- | --- |
| Container | A demo or review on one machine | Podman and network access while building |
| Development | Editing the code | Node.js 22+ and npm |

## Requirements

- **Git**, to clone the repository.
- **Podman 4.4 or newer**, for the container image.
- **About 2 GB of free disk** for the image and its build layers. The default
  two-model image is roughly 518 MB uncompressed.
- **Node.js 22 or newer** and npm, **only for development mode**. The container
  build installs its own dependencies inside the image.
- A **microphone** that the browser can reach. Browsers expose it only over
  **HTTPS or localhost**; a phone on plain `http://192.168.1.9:8080` loads the UI
  but never shows the microphone prompt.

Network access is needed while building the image (npm registry, Docker Hub,
`gcr.io` and Hugging Face or its mirror). The running container needs no CDN and
no Hugging Face access for Local mode.

## Quick start (container, recommended for a demo)

Run these commands from a clean directory:

```bash
git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git
cd RecordIt-Bingyan-Competition2026
npm ci
npm run container:build
podman run -d --name bingyan-host --restart unless-stopped -p 8080:8080 -e SETTINGS_TOKEN=choose-a-token bingyan-recordit:distroless
curl http://localhost:8080/health
```

Open `http://localhost:8080` in a Chromium-family browser. This is a secure
context, so the microphone prompt appears, and Local mode transcribes in the
browser with the vendored Whisper models.

`npm run container:build` is equivalent to a Podman build that keeps the
`HEALTHCHECK` (`--format docker`). The build vendors **both** Whisper models
into the image (Balanced `whisper-base` and Accurate `whisper-small`), which is
why the default image is about 518 MB. A clean build now verifies the shared
size and SHA-256 model checksums and retries the mirror if the primary Hugging
Face endpoint fails. The running container needs no model download, so Local
transcription works instantly and offline after the page assets load.

`SETTINGS_TOKEN=choose-a-token` sets a fixed admin token for this demo. Use any
value you like; it protects credential changes only. See
[Admin token](#admin-token) for the generated-token alternative.

### If Hugging Face is blocked

The build fetches the Whisper models from Hugging Face. Where
`huggingface.co` is unreachable, point the build at the public mirror:

```bash
podman build --format docker --build-arg HF_ENDPOINT=https://hf-mirror.com -f Containerfile -t bingyan-recordit:distroless .
```

If the model fetch still fails, use one of these fallbacks:

1. **Run development mode instead.** The dev server fetches the model once in
   the browser from a host it can reach, then caches it. See
   [Development mode](#development-mode-editing-the-code).
2. **Build the image where the fetch works.** Build
   `bingyan-recordit:distroless` on a machine or network that can reach Hugging
   Face or the mirror, then run that locally built image on the demo machine
   (for example after `podman save` and `podman load`).

## Development mode (editing the code)

Development mode runs Metro for the web app and a separate companion proxy.

```bash
cp .env.example .env
npm install
```

Edit `.env` to replay fixtures or to use another proxy origin. In development
the app already calls `http://localhost:8787` when `EXPO_PUBLIC_API_BASE_URL`
is not set:

```dotenv
EXPO_PUBLIC_API_BASE_URL=http://localhost:8787
EXPO_PUBLIC_MOCK_MODE=true
```

`EXPO_PUBLIC_MOCK_MODE=true` is optional; it replays recorded fixtures with no
microphone, ASR or network. Leave it `false` or unset for a real recording.

Start the proxy in one terminal and the web app in another:

```bash
npm run server
```

```bash
npm run web
```

Open `http://localhost:8081`. The proxy listens on `http://localhost:8787` and
serves health, translation, study-pack and transcription endpoints.

As a shortcut, `scripts/dev.sh` runs both processes with PID files, logs and
health checks:

```bash
./scripts/dev.sh up          # proxy + Expo dev server
./scripts/dev.sh status      # PID, port and health per process
./scripts/dev.sh logs        # tail the app log
./scripts/dev.sh down        # stop both
./scripts/dev.sh rebuild     # prebuild and run a native dev build
```

Use `./scripts/dev.sh up --mock` for fixture replay. Logs and PID files live
under `.run/` and are gitignored; `.env` values are never printed. See
[scripts/README.md](../scripts/README.md) for every command and option.

## First run / AI setup

Transcription stays **Local** (free, in-browser Whisper) by default. To use the
provider's speech-to-text instead, choose **Voice → Transcription → API**; API
transcription is **OpenAI only** and needs its own OpenAI key.

To set up translation and study packs:

1. Open **RecordIt → Settings**.
2. In **Translation + Study Pack**, select **API**.
3. Pick a **provider**: **PPIO**, **DeepSeek**, **OpenAI** or **Generic**.
4. Pick a **model**, paste the provider **API key**, and paste the **Admin
   token**.
5. Press **Save**, then **Test connection**.

The base URL and default model are filled automatically. **PPIO** fills the
OpenAI-compatible base URL `https://api.ppio.com/openai/v1` and offers
`zai-org/autoglm-phone-9b-multilingual`, `tencent/hy4-flash` and
`zai-org/glm-5.3-flash`. **Generic** has no preset, so open its **Advanced**
section and type the base URL yourself.

PPIO and DeepSeek serve chat completions only; they have **no ASR**. Pair either
one with **Local** transcription (recommended) or with a separate OpenAI key in
the **Voice → Transcription → API** card. A successful save also refreshes the
card summary with the provider, base URL, masked key and the note that the key
lives in the proxy's memory only.

**Test connection** uses the *saved* credentials, so save the card first. It
sends a one-token chat completion and reports **OK** with the provider's reply,
or the provider's own error. Keys stay in the proxy process and are never
returned to the browser.

### Adjusting the study pack Skill

A Skill file holds the study pack extraction instructions:
`.opencode/skills/study-pack/SKILL.md`. It tells the chat model how to extract
a study pack from a transcript. The merge instructions are in
`.opencode/skills/study-pack/references/merge.md`.

To try the Skill on a saved transcript, run this from the repository root:

```bash
npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-zh.json --local
```

The command prints the study pack for that transcript. `--local` uses the
on-device provider and needs no key. Cloud mode needs `OPENAI_API_KEY` and
optionally `OPENAI_BASE_URL` and `OPENAI_MODEL`.

The proxy loads the Skill files at start and caches them, so restart the proxy
after editing them. The container image includes the Skill files at build
time, so rebuild the image after editing them too. The testing guide is
`.opencode/skills/study-pack/references/testing.md`.

## Admin token

Credential changes are locked behind an admin token. There are two ways to get
it:

- **Fixed:** set `SETTINGS_TOKEN`: pass `-e SETTINGS_TOKEN=choose-a-token`
  when starting the container, or add a `SETTINGS_TOKEN` line to `.env` for
  the development server. The token is never echoed in the logs; the log
  prints `[server] SETTINGS_TOKEN is set` instead, and the admin token is
  that value.
- **Generated:** start the proxy without `SETTINGS_TOKEN` and read the
  one-time token from the logs. See
  [Where to find the admin token](#where-to-find-the-admin-token) below.

The token protects **key changes only**: `POST /v1/settings`, its
`DELETE`, and `POST /v1/settings/test` require the `x-settings-token` header.
`GET /v1/settings` and the key status summary stay public, and `/health` needs
no token. Paste the token into the **Admin token** field of the card you are
saving; the browser keeps it in that tab's `sessionStorage` only.

### Where to find the admin token

When `SETTINGS_TOKEN` is not set, the proxy generates an 8-character admin
token on every start and prints it once in a line like
`[server] settings token: XXXXXXXX`.

**Container.** The container is only named `bingyan-host` when it was started
with `--name bingyan-host`. To find the real name:

```bash
podman ps --format "{{.Names}}  {{.Image}}  {{.Ports}}"
```

Read the token from the container's log:

```bash
podman logs <container> | grep "settings token"
```

The log keeps one line per start. After a restart, read the last one, which is
the current token:

```bash
podman logs <container> | grep "settings token" | tail -1
```

The log is preserved when the container is stopped, so the command still works
then and shows the token of the last start.

A container started with `npm run container:run` has an auto-generated name
and is removed together with its log when it stops.

**Development server (`npm run dev:up`).** This proxy serves the development
web app on `http://localhost:8081` (proxy port `8787`) and writes the same
line to `.run/logs/server.log` in the repository root. From the repository
root:

```bash
grep "settings token" .run/logs/server.log
```

The file is rewritten on every start, so it always holds the token of the
latest start.

A generated token changes on every proxy start or restart, and the container
and the development server are separate proxies with different tokens. After
a restart, paste the new token into the **Admin token** field of the Settings
card.

## Phone testing

A phone must open the app over **HTTPS** to get the microphone. Put an HTTPS
tunnel in front of the local port:

```bash
omarchy pkg add cloudflared
cloudflared tunnel --url http://localhost:8080
```

Open the printed `https://…trycloudflare.com` URL on the phone. The tunnel needs
no same-Wi-Fi network and no firewall change. `ngrok http 8080` is an
alternative.

On phones, prefer **Cloud AI** for translation and study packs, and use
**Balanced** (`whisper-base`) if you stay local; the Accurate model can run out
of memory in a mobile browser tab.

## Verify

Run these checks after starting the container:

```bash
curl http://localhost:8080/health
# {"ok":true,"mode":"stub"}
curl -fsS -o /dev/null -w "%{http_code}\n" http://localhost:8080/vendor/transformers.min.js
# 200
```

Then, in the app:

1. Confirm **Settings → Test connection** reports **OK** for the card you
   configured.
2. Record about 10 seconds of speech.
3. Check that Chinese transcript rows appear and that the selected English or
   Spanish lane shows a translation.
4. Check the **Mock** badge. A `Mock` translation lane means the proxy returned
   stub output because no key is configured (or `STUB_MODE=true`); a live
   provider row replaces it once a valid key is saved.
5. Optionally open **Demo** and run the replay to confirm the study-pack screen
   and export render. Live-session pack generation is not wired yet.

If a call fails, read the status code:

- **401** from a Settings save means the admin token is missing or wrong
  (`settings_locked`); copy it again from the logs or the run command.
- **401/404** during **Test connection** is the provider rejecting the key
  (`401`) or the model/base URL (`404`). Check the key, the model id and, for
  Generic, the base URL.
- **503** `transcription_unavailable` means server transcription has no
  OpenAI key; use Local transcription or configure the ASR API card.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Build fails fetching models from Hugging Face | `huggingface.co` is blocked or slow | Rebuild with `--build-arg HF_ENDPOINT=https://hf-mirror.com`. If it still fails, use development mode or build on a network that can reach the models. |
| `podman run` fails with "address already in use" | Port 8080 is taken | Stop the other process, or map another host port: `-p 18080:8080` and open `http://localhost:18080`. |
| Phone loads the page but no microphone prompt | Plain LAN HTTP is not a secure context | Use an HTTPS tunnel (`cloudflared tunnel --url http://localhost:8080`) or open the app on the host at `http://localhost:8080`. |
| App does not run in Expo Go | Native recording, ASR, ML Kit and SQLite modules are required | Use the web build or an Expo development build; Expo Go is unsupported. |
| Save fails with `settings_locked` | Missing or wrong admin token | Enter the token from `podman logs bingyan-host \| grep "settings token"`, or the `SETTINGS_TOKEN` you passed to `podman run`. For another container name, the development server or a new token after a restart, see [Where to find the admin token](#where-to-find-the-admin-token). |
| Settings shows `Save failed: Unexpected token '<', "<!doctype "... is not valid JSON`, or any proxy call on the development server returns HTML | The web app is sending proxy requests to the web server instead of the proxy | Start or restart the development server with `npm run dev:up` (or `npm run dev:restart`) and hard-reload the page (Ctrl+Shift+R). In development the app uses `http://localhost:8787` when `EXPO_PUBLIC_API_BASE_URL` is not set; to use another proxy origin, set `EXPO_PUBLIC_API_BASE_URL` in `.env` and restart. The container needs no setting because the web app and the proxy share one origin. |
| Test connection returns `401 provider_error` | The provider rejected the API key | Paste a valid key, press **Save**, then **Test connection** again. |
| Test connection returns `404` or "model not found" | Unknown model id or wrong base URL | Pick a model id the provider exposes; for Generic, check the base URL ends at the OpenAI-compatible root (`…/v1`). |
| Transcription returns `503 transcription_unavailable` | Server transcription has no OpenAI key | Switch **Voice → Transcription** to **Local**, or add an OpenAI key in the ASR API card. |
| Recording is slow on a phone | In-browser Whisper is limited by the device | Use **Balanced** (`whisper-base`) or switch translation and study packs to **Cloud AI** on a stronger network. |
| Container exits or `/health` fails | Port or startup problem | Inspect `podman logs bingyan-host` and `podman inspect --format '{{.State.Health.Status}}' bingyan-host`. |

## One-shot agent prompt

The block below is a self-contained instruction for an AI coding agent. It
clones the repository, installs, builds with the Hugging Face mirror fallback,
runs the container with a fixed demo admin token, verifies health and prints the
URL, the token and the next steps. It asks no questions and prints no secret
other than the chosen demo admin token.

```text
You are setting up the RecordIt demo on this machine. Work autonomously and
do not ask any questions. Use Podman; do not install or require Node.js for the
container path.

1. Clone the repository if it is not already present, then enter it:
   git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git
   cd RecordIt-Bingyan-Competition2026
   If the directory already exists, cd into it and run `git pull --ff-only`.

2. Install the npm scripts used by the build:
   npm ci

3. Build the distroless image. Try the normal build first:
   npm run container:build
   If the build fails while downloading Whisper models from Hugging Face, retry
   with the mirror:
   podman build --format docker --build-arg HF_ENDPOINT=https://hf-mirror.com -f Containerfile -t bingyan-recordit:distroless .
   If that still fails, stop and report the failing build step and its last 20
   lines of output; do not invent a workaround.

4. Start the container with a fixed demo admin token and a restart policy:
   podman rm -f bingyan-host >/dev/null 2>&1 || true
   podman run -d --name bingyan-host --restart unless-stopped -p 8080:8080 -e SETTINGS_TOKEN=choose-a-token bingyan-recordit:distroless

5. Wait for health, retrying for up to 60 seconds:
   for i in $(seq 1 60); do
     if curl -fsS http://localhost:8080/health; then break; fi
     sleep 1
   done
   The response must be {"ok":true,"mode":"stub"}. If it never becomes healthy,
   print `podman logs bingyan-host` and stop.

6. Verify the vendored Whisper asset is served:
   curl -fsS -o /dev/null -w "%{http_code}\n" http://localhost:8080/vendor/transformers.min.js
   The status must be 200.

7. Print a short summary and nothing else secret:
   - URL: http://localhost:8080
   - Admin token: choose-a-token
   - Next steps: open the URL in a Chromium-family browser, go to
     RecordIt -> Settings, choose Translation + Study Pack -> API, select the
     provider and model, paste the provider API key and the admin token, press
     Save, then Test connection. Keep Voice -> Transcription on Local unless you
     add a separate OpenAI transcription key. For a phone, run
     `cloudflared tunnel --url http://localhost:8080` and open the HTTPS URL.

Do not print provider API keys or any other secret. Do not modify repository
files.
```

## Related documents

- [Container image](container.md): image contents, endpoints, settings API and
  the self-hosted Whisper vendor.
- [Local model options](local-models.md): Balanced vs Accurate trade-offs.
- [Browser support](browsers.md): what is tested, what is untested, and the
  promotion checklist.
- [Auxiliary scripts](../scripts/README.md): every `dev.sh` command and option.
