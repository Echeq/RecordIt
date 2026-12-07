# Development scripts

`dev.sh` starts the Expo dev server and the local companion proxy together,
tracks them with PID files, and writes logs under `.run/`. It works on macOS and
Linux with bash, `curl`, and either `lsof` or `ss`.

## Commands

| Command | What it does |
| --- | --- |
| `./scripts/dev.sh up [--mock] [--no-server] [--no-app]` | Start the proxy, then Expo. `--mock` exports `EXPO_PUBLIC_MOCK_MODE=true` and `STUB_MODE=true`; `--no-server` / `--no-app` skip one side. |
| `./scripts/dev.sh down` (alias `stop`) | Stop Expo, then the proxy, and remove PID files. |
| `./scripts/dev.sh restart [--mock]` | Run `down`, then `up` with the same flags. |
| `./scripts/dev.sh status` | Print a table of PID, port, listening state, health, and log path. Exits 0 only when both are healthy. |
| `./scripts/dev.sh logs [app\|server] [-f\|--follow]` | Tail the last 80 lines, or follow with `-f`. Defaults to `app`. |
| `./scripts/dev.sh rebuild [ios\|android\|both]` | Stop Expo, run `npx expo prebuild --clean`, then `npx expo run:ios` and/or `npx expo run:android` in the foreground. |
| `./scripts/dev.sh doctor` | Print Node/npm versions, `.env` presence, ports, PID files, health, and one next step. |
| `./scripts/dev.sh help` | Show command help. |

The same entry points are available through npm: `npm run dev:up`,
`npm run dev:down`, `npm run dev:restart`, and `npm run dev:status`.

`./scripts/dev.sh up --mock` also works for the UI-only Expo Go demo: it forces
`EXPO_PUBLIC_MOCK_MODE=true` and `STUB_MODE=true`, so fixtures replay without
native recording, ASR, or network.

## Examples

```sh
# Proxy and Metro in mock mode, with logs and health checks
./scripts/dev.sh up --mock

# Proxy only, useful for a fast smoke test
./scripts/dev.sh up --mock --no-app

# Inspect state, then follow the proxy log
./scripts/dev.sh status
./scripts/dev.sh logs server -f

# Native config changed: rebuild the dev client
./scripts/dev.sh rebuild ios
```

## Ports and environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | Companion proxy port, also used by `/health`. |
| `METRO_PORT` | `8081` | Expo / Metro port, checked through `/status`. |

`dev.sh` loads `.env` automatically when it exists, without printing its
contents. Both processes inherit the resulting environment; `--mock` forces the
offline stub mode on top of it. Because `.env` is sourced after the shell
environment, a key in `.env` wins over the same key exported in the shell; edit
`.env` (or remove the key) to change a port.

State lives in:

```text
.run/
├── server.pid
├── app.pid
└── logs/
    ├── server.log
    └── app.log
```

`.run/` is gitignored.

## Safety notes

- `down` only kills a PID-file process or a port listener whose command matches
  `expo start`, `npx expo`, `tsx src/server/main.ts`, or `npm ... run server`.
  Anything else on those ports is reported and left alone.
- The proxy must answer `/health` within 30 seconds; Expo is warned about after
  60 seconds but does not fail `up`, because Metro can still be booting.
- `rebuild` is intentionally not part of `up` or the smoke test. It changes
  native projects and needs the iOS/Android toolchains.
- Logs can contain request metadata. The script never echoes `.env` contents,
  and the proxy logs messages rather than keys.
