# Install and start with Podman (or Docker)

This guide starts RecordIt with Podman or Docker, on Linux, macOS or Windows,
from the ready-made image or by building the image yourself. At the end the
app runs at `http://localhost:8080`.

On this page: [What you need](#what-you-need) · [Steps](#steps) ·
[Option A: ready-made image](#option-a-use-the-ready-made-image) ·
[Option B: build it yourself](#option-b-build-the-image-yourself) ·
[Next](#next) [Problems](#problems) ·
[Docker instead of Podman](#docker-instead-of-podman)

## What you need

- **Git**, to clone the repository. Only option B needs it.
- **Podman 4.4 or newer, or Docker**. Install Podman as shown below.
- A **browser with a microphone**.
- **Network access**, to download the image or while the image builds.
- About **2 GB of free disk space** for the image and its build layers.

Node.js is not needed: the image comes ready-made or builds itself.

To install Podman:

| System | How to install Podman |
| --- | --- |
| Linux | Install the `podman` package with your distribution's package manager. |
| macOS | Run `brew install podman`, then `podman machine init` and `podman machine start`. |
| Windows | Install Podman Desktop from <https://podman.io>. |

## Steps

Option A downloads the ready-made image and needs no build. Option B builds
the image yourself from the source code. The image is published by the
project's "Publish image" workflow on GitHub; until the first publication,
use option B.

### Option A: use the ready-made image

1. Download the image and start the container. Run the command for the tool
   you have.

   With Docker:

   ```bash
   docker run -d --name recordit -p 8080:8080 ghcr.io/echeq/recordit:latest
   ```

   With Podman:

   ```bash
   podman run -d --name recordit -p 8080:8080 ghcr.io/echeq/recordit:latest
   ```

2. Open [http://localhost:8080](http://localhost:8080) in your browser.

3. Find the admin token when you need to save an API key. The container is
   named `recordit` and prints the token in its log, in a line like
   `[server] settings token: XXXXXXXX`.

   With Docker:

   ```bash
   docker logs recordit | grep "settings token" | tail -1
   ```

   With Podman:

   ```bash
   podman logs recordit | grep "settings token" | tail -1
   ```

### Option B: build the image yourself

1. Clone the repository and enter its folder.

   ```bash
   git clone https://github.com/Echeq/RecordIt.git
   cd RecordIt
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

These commands are for the container of option B. With option A, the container
is named `recordit`: its command is in step 3 of option A.

### Stop, remove and update

| To do this | Run |
| --- | --- |
| Stop and remove the container | `podman rm -f bingyan-host` |
| Start it again | `podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless` |
| Update | Rebuild with the build command from step 2. Then remove the container and start it again. |

With option A, the container is named `recordit`: stop and remove it with
`docker rm -f recordit` or `podman rm -f recordit`. To update, first download
the newest image with `docker pull ghcr.io/echeq/recordit:latest` or
`podman pull ghcr.io/echeq/recordit:latest`, then remove the container and
start it again with the command of option A.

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
| The image cannot be pulled | The first image has not been published yet. Use option B to build it. |
| The build cannot download the speech models from `huggingface.co` | Add the mirror to the build command: `podman build --format docker --build-arg HF_ENDPOINT=https://hf-mirror.com -f Containerfile -t bingyan-recordit:distroless .` |
| `podman run` fails with "address already in use" | Port 8080 is taken. In the start command of option A or B, replace `-p 8080:8080` with `-p 18080:8080`, then open `http://localhost:18080`. |
| A phone loads the page but never asks for the microphone | The microphone needs HTTPS. See [Microphone needs HTTPS or localhost](container.md#microphone-needs-https-or-localhost). |
| Saving in Settings fails with `settings_locked` | The admin token is missing or wrong. Read it again: see [Find the admin token](#find-the-admin-token). |

## Docker instead of Podman

Docker is an alternative that the RecordIt team has not tested. The steps are
the same, with `docker` in place of `podman` and without `--format docker`:

```bash
docker build -f Containerfile -t bingyan-recordit:distroless .
docker run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
```
