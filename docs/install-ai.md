# Install and start with an AI prompt

This guide gives you one prompt to paste into an AI coding agent. The agent
then installs and starts RecordIt at `http://localhost:8080` for you.

## What you need

- An **AI coding agent** that can run commands on your computer, for example
  OpenCode, Claude Code, Cursor or a similar tool.
- **Git** for the npm path, or **Podman** for the container path. The published
  image needs no clone and no build.

## Steps

1. Copy the prompt in the block below.
2. Paste it into your AI coding agent.
3. Answer the agent when it asks to install something.

```text
Set up RecordIt on this computer. Work step by step. If a step fails, stop and
tell me what failed.

1. Detect my operating system: Linux, macOS or Windows.

2. Use the npm path unless I ask for the container path.
   - npm path: needs Git, Node.js 22 (the version in .nvmrc) and npm.
   - Container path: needs Podman. Node.js is not needed. Use Podman, not
     Docker: the RecordIt team has not tested Docker.

3. Check what is missing. Install only what is missing, with the system's own
   package manager. Ask me before you install anything.

4. Start the app, and leave it running when you are done.
   - npm path:
     git clone https://github.com/Echeq/RecordIt.git
     cd RecordIt
     npm ci
     npm run web:standalone:serve
     The first run downloads the speech models (about 350 MB) and takes a few
     minutes. If the model download from huggingface.co is blocked, run this
     instead of the last command:
     HF_ENDPOINT=https://hf-mirror.com npm run web:standalone:serve
   - Container path (published image, the fast path; no clone and no build):
     podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
     If I ask you to build from source instead, clone the repository and run:
     podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
     podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
     If the model download from huggingface.co is blocked, add this option to
     the build command: --build-arg HF_ENDPOINT=https://hf-mirror.com

5. Wait until GET http://localhost:8080/health answers JSON with "ok":true.

6. Report to me:
   - the address to open: http://localhost:8080
   - for the container path, the admin token from the container log:
     podman logs bingyan-host | grep "settings token" | tail -1

7. Then tell me the three first steps in the app:
   - Tools → RecordIt → Settings: in Translation + Study Pack, save a chat
     provider key (OpenAI, DeepSeek, PPIO or Generic) with the admin token.
     For cloud speech-to-text, also save the separate Alibaba Cloud DashScope
     key in Voice → Transcription → API, then choose API there.
   - Record now: record a lecture.
   - Saved: find the session.

8. Never print or store API keys. If one is needed, ask me to paste it into
   the Settings screen of the app.
```

## Next

When the agent finishes, check two things:

- [http://localhost:8080](http://localhost:8080) opens the RecordIt app.
- The browser asks for the microphone when you start a recording.

To do the same steps yourself, read [Install and start with npm](install-npm.md)
or [Install and start with Podman (or Docker)](install-podman.md).

## Problems

| Problem | Fix |
| --- | --- |
| The agent stops or a step fails | Do the steps yourself: [npm guide](install-npm.md) or [Podman guide](install-podman.md). |
| Port 8080 is already in use | Use another port. See [Problems in the npm guide](install-npm.md#problems) or [in the Podman guide](install-podman.md#problems). |
| The browser does not ask for the microphone | Open `http://localhost:8080`, not another address. Browsers expose the microphone only on HTTPS or `localhost`. |
| Settings needs a "settings token" | This is the admin token. Read it from the log: [Where to find the admin token](install.md#where-to-find-the-admin-token). |
