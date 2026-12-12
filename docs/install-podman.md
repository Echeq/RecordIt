# Install and start with Podman (or Docker)

This guide runs the published RecordIt image with Podman, or builds it from
source, on Linux, macOS or Windows. At the end the app runs at
`http://localhost:8080`.

On this page: [What you need](#what-you-need) ·
[Run the published image](#run-the-published-image) ·
[Build from source](#build-from-source) ·
[Find the admin token](#find-the-admin-token) ·
[Stop, remove and update](#stop-remove-and-update) · [Next](#next)
[Problems](#problems) · [Docker instead of Podman](#docker-instead-of-podman)

## What you need

- **Podman 4.4 or newer**, or Docker. Install it as shown below.
- A **browser with a microphone**.
- **Network access** for the pull, about 520 MB, and about **1 GB of free disk
  space**.
- **Git** and about **2 GB of free disk space** only if you build from source.

Node.js is not needed: the image already contains the web export, the companion
proxy and the speech models.

To install Podman:

| System | How to install Podman |
| --- | --- |
| Linux | Install the `podman` package with your distribution's package manager. |
| macOS | Run `brew install podman`, then `podman machine init` and `podman machine start`. |
| Windows | Install Podman Desktop from <https://podman.io>. |

## Run the published image

The image `ghcr.io/echeq/recordit:latest` is public, so the pull needs no login
and there is nothing to clone or build:

```sh
podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
```

Open [http://localhost:8080](http://localhost:8080). The first run pulls about
520 MB; later runs reuse the image.

Besides `latest`, the package publishes a `sha-<7>` tag for every publish and a
`<version>` tag for each `v*` release. The image is built and published by
[`.github/workflows/publish-image.yml`](../.github/workflows/publish-image.yml)
on GitHub Actions.

Default mode is **stub**: without a provider key, translation and study packs
return deterministic output. Saving a key needs the admin token, which the
container prints in its log; see [Find the admin token](#find-the-admin-token).

The image is `linux/amd64` only. On Apple Silicon add `--platform linux/amd64`
to the run command: Podman emulates the image, so it is slower. Alternatively,
build from source as described below.

## Build from source

Build the image yourself if you cannot run the amd64 image or you change the
container.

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

Build arguments such as the Whisper models and the Hugging Face mirror are in
[Container image](container.md#self-hosted-whisper-vendor).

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
| Start the published image again | `podman run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest` |
| Start a source build again | `podman run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless` |
| Update the published image | Run `podman pull ghcr.io/echeq/recordit:latest`, then remove the container and run it again. |
| Update a source build | Rebuild with the build command from step 2. Then remove the container and start it again. |

## Next

- [AI setup](ai-setup.md): add an API key for cloud study packs and cloud
  translation.
- [Microphone needs HTTPS or localhost](container.md#microphone-needs-https-or-localhost):
  read this before you record on a phone.
- [Container image](container.md): image contents, tags, endpoints and the
  settings API.
- [All documentation](README.md).

## Problems

| Problem | Fix |
| --- | --- |
| `podman pull` fails with "denied" or "not found" | The tag does not exist. Use `latest`, a `sha-<7>` tag or a release `<version>` tag in the run command. |
| The container warns about the CPU architecture or exits at once | The image is `linux/amd64`. Add `--platform linux/amd64` to the run command, or build from source on this machine. |
| The build cannot download the speech models from `huggingface.co` | Add the mirror to the build command: `podman build --format docker --build-arg HF_ENDPOINT=https://hf-mirror.com -f Containerfile -t bingyan-recordit:distroless .` |
| `podman run` fails with "address already in use" | Port 8080 is taken. In the run command, replace `-p 8080:8080` with `-p 18080:8080`, then open `http://localhost:18080`. |
| A phone loads the page but never asks for the microphone | The microphone needs HTTPS. See [Microphone needs HTTPS or localhost](container.md#microphone-needs-https-or-localhost). |
| Saving in Settings fails with `settings_locked` | The admin token is missing or wrong. Read it again: see [Find the admin token](#find-the-admin-token). |

## Docker instead of Podman

Docker is an alternative that the RecordIt team has not tested. The commands
are the same, with `docker` in place of `podman`.

Run the published image:

```bash
docker run -d --name bingyan-host -p 8080:8080 ghcr.io/echeq/recordit:latest
```

Build from source, without `--format docker`:

```bash
docker build -f Containerfile -t bingyan-recordit:distroless .
docker run -d --name bingyan-host -p 8080:8080 bingyan-recordit:distroless
```
