# RecordIt

RecordIt records a lecture, transcribes it in the browser and turns it into a
study pack with the important information, the class content and its glossary.

## Index

- **Start:** 1. [With npm](docs/install-npm.md) ·
  2. [With Podman or Docker](docs/install-podman.md) ·
  3. [With an AI prompt](docs/install-ai.md)
- **Use:** [Record a class](#record-a-class) ·
  [Set up the AI key](docs/ai-setup.md) · [Saved sessions](#saved-sessions) ·
  [Try it without a microphone](#try-it-without-a-microphone) ·
  [Use it on a phone](docs/install.md#phone-testing)
- **Learn:** [What it does](#what-it-does) · [Status](#status) ·
  [Browsers](docs/browsers.md) · [Speech models](docs/local-models.md) ·
  [Security notes](#security-notes)
- **Go further:** [Project structure](#project-structure) ·
  [All documentation](docs/README.md) ·
  [Product requirements](product/README.md) ·
  [Implementation notes](src/README.md) · [Contributing](CONTRIBUTING.md) ·
  [Troubleshooting](docs/install.md#troubleshooting) · [License](#license)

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

```sh
podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
```

Open http://localhost:8080.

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
├── product/                         README.md and user-flow.md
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

The required layout is `src/` with the code and its `src/README.md`, a root
`README.md`, and `product/` with its `README.md`.

## License

MIT. See [LICENSE](LICENSE).

Third-party libraries and the speech models keep their own licenses.
