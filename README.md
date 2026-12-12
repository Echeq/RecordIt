# RecordIt

RecordIt is a class assistance tool for the Hustoday campus platform: record a
lecture with one tap, follow the transcript live in your own language (English,
Spanish or Chinese), and get a study pack of what was said, with the important
information (homework, exams and their dates, highlighted topics), the class
content (topic, summary, key points and a glossary) and the extra remarks. Every
session is saved on your device with its full transcript, and each entry of the
pack links back to the line it came from. Audio never leaves your device; live
translation and the cloud study pack use an AI key, and without one the study
pack is still built on your device. RecordIt uses the Hustoday-style interface,
and connecting it to Hustoday accounts is planned.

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

You need Podman or Docker.

Ready-made image (no build, no Node.js):

```sh
docker run -d --name recordit -p 8080:8080 ghcr.io/echeq/recordit:latest
podman run -d --name recordit -p 8080:8080 ghcr.io/echeq/recordit:latest
```

Open http://localhost:8080.

The image is published by the project's "Publish image" workflow on GitHub; until
the first publication, build it yourself with the commands below.

Build it yourself:

```sh
podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
```

Full guide: [With Podman or Docker](docs/install-podman.md).

### 3. With an AI prompt

Copy the ready-to-paste prompt into your AI assistant to set RecordIt up.

Full guide, with the prompt: [With an AI prompt](docs/install-ai.md).

## Record a class

1. Open the address of your installation, for example http://localhost:8080.
2. Open **Tools → RecordIt → Record now**.
3. Choose the language pair.
4. Accept the consent screen.
5. Speak, then press **Stop** and tap **View study pack**.

The study pack has three sections: **Important**, **Class content** and
**Extra**.

Without an API key the pack is built on the device, and its glossary has no
translations.

## Saved sessions

- Every session is saved on the device. Saving never uploads anything.
- **RecordIt → Saved** lists them, most recent first.
- A session opens with a **Transcript** tab and a **Study pack** tab. Tapping
  a citation jumps to its transcript line and highlights it.

Clearing the browser's site data for the app removes the saved sessions. You
can also delete a session from its own screen.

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
- Processes the lecture in the cloud or on the device. If the cloud fails, the
  on-device provider takes over.
- Saves each session on the device.
- Exports the finished pack as `LecturePack JSON v2`.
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
- **Tested** only on Brave (Chromium) desktop on Linux. Every other browser is
  untested, so do not claim support. Details: [Browsers](docs/browsers.md).
- **Not verified yet:** cloud study packs and real-provider translation have
  only run in stub mode, never with a valid key.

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

## Project structure

| Required by the competition | Where it is |
| --- | --- |
| `src/` with the code | `src/app`, `src/domain`, `src/features`, `src/server`, `src/ui` |
| `src/README.md` with the implementation notes | [src/README.md](src/README.md) |
| `README.md` with how to deploy | this page, see [Start in three ways](#start-in-three-ways) |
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
