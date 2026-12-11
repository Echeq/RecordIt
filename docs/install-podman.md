# Install and start with Podman (or Docker)

This guide builds the RecordIt image and starts it with Podman, on Linux, macOS
or Windows. At the end the app runs at `http://localhost:8080`.

On this page: [What you need](#what-you-need) · [Steps](#steps) · [Next](#next)
[Problems](#problems) · [Docker instead of Podman](#docker-instead-of-podman)

## What you need

- **Git**, to clone the repository.
- **Podman 4.4 or newer**. Install it as shown below.
- A **browser with a microphone**.
- **Network access** while the image builds.
- About **2 GB of free disk space** for the image and its build layers.

Node.js is not needed: the image builds itself.

To install Podman:

| System | How to install Podman |
| --- | --- |
| Linux | Install the `podman` package with your distribution's package manager. |
| macOS | Run `brew install podman`, then `podman machine init` and `podman machine start`. |
| Windows | Install Podman Desktop from <https://podman.io>. |

## Steps

1. Clone the repository and enter its folder.

   ```bash
   git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git
   cd RecordIt-Bingyan-Competition2026
   ```

2. Build the image. This takes a few minutes and downloads the speech models.

   ```bash
   podman build --format docker -f Containerfile -t bingyan-recordit:distroless .
   ```

3. Start the container.

   ```bash
   podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
   ```

4. Open [http://localhost:8080](http://localhost:8080) in your browser.

### Find the admin token

Saving an API key needs the admin token. The container prints it in its log,
in a line like `[server] settings token: XXXXXXXX`:

```bash
podman logs bingyan-host | grep "settings token" | tail -1
```

`grep` and `tail` are Linux and macOS commands. On Windows, run
`podman logs bingyan-host` and look for the line with `settings token`.

### Stop, remove and update

| To do this | Run |
| --- | --- |
| Stop and remove the container | `podman rm -f bingyan-host` |
| Start it again | `podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless` |
| Update | Rebuild with the build command from step 2. Then remove the container and start it again. |

## Next

- [AI setup](ai-setup.md): add an API key for cloud study packs and cloud
  translation.
- [Microphone needs HTTPS or localhost](container.md#microphone-needs-https-or-localhost):
  read this before you record on a phone.
- [Container image](container.md): image contents, endpoints and the settings
  API.
- [All documentation](README.md).

## Problems

| Problem | Fix |
| --- | --- |
| The build cannot download the speech models from `huggingface.co` | Add the mirror to the build command: `podman build --format docker --build-arg HF_ENDPOINT=https://hf-mirror.com -f Containerfile -t bingyan-recordit:distroless .` |
| `podman run` fails with "address already in use" | Port 8080 is taken. In the command of step 3, replace `-p 8080:8080` with `-p 18080:8080`, then open `http://localhost:18080`. |
| A phone loads the page but never asks for the microphone | The microphone needs HTTPS. See [Microphone needs HTTPS or localhost](container.md#microphone-needs-https-or-localhost). |
| Saving in Settings fails with `settings_locked` | The admin token is missing or wrong. Read it again: see [Find the admin token](#find-the-admin-token). |

## Docker instead of Podman

Docker is an alternative that the RecordIt team has not tested. The steps are
the same, with `docker` in place of `podman` and without `--format docker`:

```bash
docker build -f Containerfile -t bingyan-recordit:distroless .
docker run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
```
