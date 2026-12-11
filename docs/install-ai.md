# Install and start with an AI prompt

This guide gives you one prompt to paste into an AI coding agent. The agent
then installs and starts RecordIt at `http://localhost:8080` for you.

## What you need

- An **AI coding agent** that can run commands on your computer, for example
  OpenCode, Claude Code, Cursor or a similar tool.
- **Git**.

## Steps

1. Copy the prompt in the block below.
2. Paste it into your AI coding agent.
3. Answer the agent when it asks to install something.

```text
Set up RecordIt on this computer. Work step by step. If a step fails, stop and
tell me what failed.

1. Clone the repository and enter it:
   git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git
   cd RecordIt-Bingyan-Competition2026

2. Detect my operating system: Linux, macOS or Windows.

3. Use the npm path unless I ask for the container path.
   - npm path: needs Git, Node.js 22 (the version in .nvmrc) and npm.
   - Container path: needs Git and Podman. Node.js is not needed. Use Podman,
     not Docker: the RecordIt team has not tested Docker.

4. Check what is missing. Install only what is missing, with the system's own
   package manager. Ask me before you install anything.

5. Start the app, and leave it running when you are done.
   - npm path:
     npm ci
     npm run web:standalone:serve
     The first run downloads the speech models (about 350 MB) and takes a few
     minutes. If the model download from huggingface.co is blocked, run this
     instead of the second command:
     HF_ENDPOINT=https://hf-mirror.com npm run web:standalone:serve
   - Container path:
     podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
     podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
     If the model download from huggingface.co is blocked, add this option to
     the build command: --build-arg HF_ENDPOINT=https://hf-mirror.com

6. Wait until GET http://localhost:8080/health answers JSON with "ok":true.

7. Report to me:
   - the address to open: http://localhost:8080
   - for the container path, the admin token from the container log:
     podman logs bingyan-host | grep "settings token" | tail -1

8. Then tell me the three first steps in the app:
   - Tools → RecordIt → Settings: save an API key with the admin token.
   - Record now: record a lecture.
   - Saved: find the session.

9. Never print or store API keys. If one is needed, ask me to paste it into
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
