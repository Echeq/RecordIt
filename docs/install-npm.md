# Install and start with npm

This guide installs RecordIt from its source code with npm, on Linux, macOS or
Windows. At the end the app runs at `http://localhost:8080` and you can record.

Record and get an on-device study pack with no container tool and no API key.
Cloud study packs and cloud translation need an API key: [AI setup](ai-setup.md).

## What you need

- **Git**, to clone the repository.
- **Node.js 22** (the version in `.nvmrc`) and **npm**.
- A **browser with a microphone**.
- About **1 GB of free disk space** for the speech models.

## Steps

1. Clone the repository and enter its folder.

   ```bash
   git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git
   cd RecordIt-Bingyan-Competition2026
   ```

2. Install the dependencies.

   ```bash
   npm ci
   ```

3. Start the app.

   ```bash
   npm run web:standalone:serve
   ```

   This command builds the web app, downloads the speech models once (about
   350 MB) and starts everything. The first run takes a few minutes.

4. Open [http://localhost:8080](http://localhost:8080) in your browser.

To stop the app, press `Ctrl+C`. To start it again later, run the same command,
`npm run web:standalone:serve`. The models are already downloaded.

**For developers**

- `npm run dev:up` starts the development server on `http://localhost:8081`.
  Use it to edit the code.
- Local transcription does not work there: that server does not serve the
  speech models.
- To record, use `npm run web:standalone:serve`.

## Next

- [Install and start with Podman (or Docker)](install-podman.md): the same app
  in a container, with no Node.js.
- [Install and start with an AI prompt](install-ai.md): let an AI coding agent
  do these steps.
- [AI setup](ai-setup.md): add an API key for cloud study packs and cloud
  translation.
- [All documentation](README.md).

## Problems

| Problem | Fix |
| --- | --- |
| Port 8080 is already in use | Start on another port: `PORT=8090 npm run web:standalone:serve`. Then open `http://localhost:8090`. |
| The browser does not ask for the microphone | Open `http://localhost:8080`, not another address. Browsers expose the microphone only on HTTPS or `localhost`. |
| Settings needs a "settings token" | This is the admin token. Read it from the log: [Where to find the admin token](install.md#where-to-find-the-admin-token). |
| The model download from `huggingface.co` is blocked | Run `HF_ENDPOINT=https://hf-mirror.com npm run web:standalone:serve`. This setting applies to the download step. |

`PORT=8090` and `HF_ENDPOINT=...` at the start of a command are Linux and
macOS shell syntax. On Windows, set the variable first, then run the command.
