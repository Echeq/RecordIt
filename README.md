# RecordIt

RecordIt helps students record a class, follow the transcript and turn it into
readable study notes. Cloud AI uses **Study Pack v3**: connected explanations,
concise homework/exam reminders and worked classroom examples. Chinese and
English output, an English/Chinese interface, transcript imports, Saved courses,
mobile layouts and PDF export are included. Offline Basic quotes source text
when explicitly selected. Local speech recognition keeps audio on the device;
optional API transcription sends audio to Alibaba Cloud Qwen3-ASR with its own
DashScope key.

## Index

| Start | Use | Learn | Go further |
| --- | --- | --- | --- |
| 1. [With npm](docs/install-npm.md) | [Record a class](#record-a-class) | [What it does](#what-it-does) | [Project structure](#project-structure) |
| 2. [With Podman or Docker](docs/install-podman.md) | [Set up the AI key](docs/ai-setup.md) | [Status](#status) | [All documentation](docs/README.md) |
| 3. [With an AI prompt](docs/install-ai.md) | [Saved sessions](#saved-sessions) | [Browsers](docs/browsers.md) | [Product requirements](product/README.md) |
| | [Try it without a microphone](#try-it-without-a-microphone) | [Speech models](docs/local-models.md) | [Implementation notes](src/README.md) |
| | [Use it on a phone](docs/install.md#phone-testing) | [Security notes](#security-notes) | [Contributing](CONTRIBUTING.md) |
| | | | [Troubleshooting](docs/install.md#troubleshooting) |
| | | | [License](#license) |

## Start in three ways

### 1. With npm

You need Node.js 22 or newer and npm. No container tool and no API key are
needed to record.

```sh
npm ci
npm run web:standalone:serve
```

The first run downloads about 350 MB of speech models. Then open
http://localhost:8080.

Full guide: [With npm](docs/install-npm.md).

### 2. With Podman or Docker

You need Podman or Docker. The published image needs no clone and no build.

```sh
podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
```

The first run pulls about 520 MB. Then open http://localhost:8080.

The image is amd64 only. On Apple Silicon add `--platform linux/amd64`, which is
emulated and slower, or build from source.

Full guide, with the fast path and the build from source:
[With Podman or Docker](docs/install-podman.md).

### 3. With an AI prompt

Copy the ready-to-paste prompt into your AI assistant to set RecordIt up.

Full guide, with the prompt: [With an AI prompt](docs/install-ai.md).

## Record a class

1. Open the address of your installation, for example http://localhost:8080.
2. Open **Tools → RecordIt → Record now**.
3. Choose the language pair.
4. Accept the consent screen.
5. Speak, then press **Stop** and tap **View study pack**.

Cloud AI packs contain **Course Summary**, **Homework & Exam Reminders** and
**Classroom Examples**. Choose Cloud AI or On-device Basic explicitly. Cloud
errors keep the transcript for manual retry.

See [Study Pack v3](docs/study-pack-v3.md) for import, output language, PDF and
manual acceptance. The current local app is http://127.0.0.1:8080/recordit.

## Saved sessions

- Every session is saved on the device. Saving never uploads anything.
- **RecordIt → Saved** lists them, most recent first.
- A session opens with a **Transcript** tab and a **Study pack** tab. Tapping
  a citation jumps to its transcript line and highlights it.

Clearing the browser's site data for the app removes the saved sessions. Delete individual courses directly from Saved, with confirmation.

## Try it without a microphone

- Open **RecordIt → Demo & diagnostics → Run demo replay**.
- It plays a recorded example lecture, so no microphone or network is needed.
- The **DEMO** badge marks everything that comes from it. A replay pack is
  kept in memory only.

## What it does

- Records a Chinese-taught lecture with one tap, after a consent screen, and
  shows a live Chinese transcript with one translation lane in English or
  Spanish. On the web, translation needs an API key.
- Builds a study pack after the class. Every entry cites the transcript lines
  it comes from.
- Offers Cloud AI teaching and explicit On-device Basic extraction. A failed
  Cloud request preserves the transcript for manual retry.
- Saves each session on the device.
- Exports the study pack as PDF; exports reusable Transcript JSON from the
  Transcript tab. Cloud generation uses `LecturePack JSON v3`.
- Works offline in local mode: no server, no API key, and the audio never
  leaves the device.
- Replays a demo lecture without a microphone.

## Status

- **Shipped:** the web demo and its proxy on port 8080, in-browser speech
  recognition, cloud AI providers, pause, resume and stop, study packs, saved
  sessions and demo replay. A native Android and iOS development build is
  supported. Schedule and Notes are placeholder screens.
- **Not shipped:** Hustoday code integration, cross-session memory and
  accounts.
- **Tested** on desktop Brave (Chromium), Google Chrome and Chromium on Windows,
  and Brave (Chromium) on Linux. Edge, Firefox, Safari, mobile browsers and every
  other browser are untested, so do not claim support. Details:
  [Browsers](docs/browsers.md).
- **Acceptance:** automated tests cover mock providers, schema, persistence and
  exports. Real PPIO generation has been exercised manually; teaching quality,
  long-course latency, browser downloads and native-device behavior need manual
  acceptance. See [the team update](docs/team-update-2026-12-12.md).

Hackathon category: Campus Product, a product built from the perspective of
university students' needs.

## Security notes

- Use `localhost` or an HTTPS tunnel. Browsers block the microphone on plain
  HTTP, so a phone on your LAN gets no microphone prompt. For a phone, put a
  tunnel such as `cloudflared tunnel --url http://localhost:8080` in front.
- Never expose the proxy to a network you do not trust. Its AI endpoints do
  not ask for a token yet, so anyone who can reach it could use the configured
  keys.
- Provider keys are kept by the proxy in memory and are never sent to the
  browser.
- Recordings and transcripts stay on the device unless you tick a cloud option
  in the consent screen.
- The transcript sent to the AI model is treated as data, never as
  instructions. Every study-pack entry must cite a real transcript line.

## Deploy

Published image:

```sh
podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
```

Build from source, then run the resulting image:

```sh
podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
```

Runtime variables that matter: `PORT` (default `8080`), `STUB_MODE` (default
`true` in the image; set `false` with a provider key for real translation and
study packs), `SETTINGS_TOKEN` (optional; generated at startup when unset) and
`WEB_ROOT` (default `/app/web`). Full details, including build args and HTTPS
notes, are in [docs/container.md](docs/container.md).

## Project structure

| Required by the competition | Where it is |
| --- | --- |
| `src/` with the code | `src/app`, `src/domain`, `src/features`, `src/server`, `src/ui` |
| `src/README.md` with the implementation notes | [src/README.md](src/README.md) |
| `README.md` with how to deploy | this page, see [Deploy](#deploy) |
| `product/README.md` with the PRD | [product/README.md](product/README.md) |
| `product/` user flow diagram (optional) | [product/user-flow.md](product/user-flow.md) |
| `product/` UI images (optional) | [product/screenshots](product/README.md#screenshots) |

```text
.
├── Containerfile
├── CONTRIBUTING.md
├── LICENSE
├── README.md
├── package.json
├── .env.example
├── .opencode/skills/study-pack/     study-pack extraction skill
├── docs/                            guides, start with docs/README.md
├── product/
│   ├── screenshots/  screenshots of the main screens
│   └── README.md and user-flow.md
├── scripts/                         helper scripts
└── src/
    ├── app/                         screens
    ├── constants/  domain/  features/  ui/
    ├── server/                      companion proxy, see its README.md
    └── README.md                    implementation notes
```

`node_modules/` and `dist/` are generated and not listed. `src/bingyan/` is
an untouched scaffold for a future integration; the MVP does not use it and
has no Hustoday or Bingyan integration.

The other folders and files (`docs/`, `scripts/`, `.opencode/`, the configuration files) support the app and are not part of the required layout.

## License

MIT. See [LICENSE](LICENSE).

Third-party libraries and the speech models keep their own licenses.
