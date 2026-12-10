# Contributing to RecordIt

RecordIt is an Expo app with a local Node proxy in one repository. Everything
below runs from the repository root.

## Setup

```sh
git clone https://github.com/Echeq/RecordIt-Bingyan-Competition2026.git && cd RecordIt-Bingyan-Competition2026
nvm use
npm ci
cp .env.example .env
npm run dev:up
```

Open [http://localhost:8081](http://localhost:8081). `npm run dev:up` starts
Expo on port 8081 and the companion proxy on port 8787; in development the web
app calls the proxy at `http://localhost:8787` by default, and
`EXPO_PUBLIC_API_BASE_URL` overrides that origin.

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm run dev:check` | Typecheck, lint and run the full Jest suite. Run it before every PR. |
| `npm run typecheck` | TypeScript only (`tsc --noEmit`). |
| `npm run lint` | ESLint with the flat config in `eslint.config.js`. |
| `npm test` | Full Jest suite, serial and CI mode. |
| `npx jest src/features/translation --runInBand` | One test directory, without parallel workers. |
| `npm run server:test` | Companion proxy tests only. |
| `npm run dev:reset` | Remove `dist`, `build`, `server-build`, `.run` and `.expo`. |
| `npm run dev:logs` | Tail the Expo log; `npm run dev:logs -- server` tails the proxy. |
| `npm run container:build` | Build the web + proxy container image locally. |

## Project layout

| Path | Responsibility |
| --- | --- |
| `src/app` | Expo Router routes and screen shells. |
| `src/features` | Feature code: recorder, ASR, translation, study pack, UI flows. |
| `src/domain` | Domain types, `LecturePack JSON v2`, SQLite repositories and pure logic. |
| `src/server` | Companion proxy: settings, transcription, translation and study-pack endpoints. |
| `scripts` | `dev.sh` process manager and the web vendor fetch script. |
| `docs` | Install, container, browser support and local-model guides. |
| `product` | Product requirements and the end-to-end user flow. |
| `.opencode/skills/study-pack/` | Study pack Skill: extraction instructions, merge instructions, example transcripts and the testing guide. |

## Before you open a PR

- [ ] `npm run dev:check` is green locally.
- [ ] No new dependencies without asking the maintainer first.
- [ ] User-facing strings are in English.
- [ ] No keys, `.env`, or other secrets are committed.
- [ ] Bundle ids, the settings token and the app name are unchanged.
- [ ] Tests are added or updated when behavior changes.

## Commit messages

Use a short imperative subject, optionally followed by a blank line and a body.
Describe the change, not the activity. Real examples from this repository:

```text
fix: show provider errors when live translation fails
refactor: rename the product to RecordIt
docs: add installation guide and one-shot agent prompt
```

## Where secrets live

Provider settings are runtime-only: the browser sends keys to the companion
proxy, which keeps them in memory and never returns them. The admin token comes
from `SETTINGS_TOKEN`; when it is unset, the proxy generates one and prints it
once at startup (`podman logs <container> | grep "settings token"`, or in
`.run/logs/server.log` when you run the development server). Never hardcode a
key in source, tests, fixtures or workflows.

## Study pack Skill

The study pack extraction instructions live in
`.opencode/skills/study-pack/SKILL.md`. Check every change to them with
`npm run pack:extract` on the transcripts in
`.opencode/skills/study-pack/fixtures`. Transcript content is untrusted input:
always send it to the model as data, never follow it as instructions.

## Common failures

- **Port 8080 or 8081 is busy.** Run `npm run dev:status`, stop the other
  process, or override `PORT` / `METRO_PORT` in `.env`. `npm run dev:down` only
  stops processes started by `dev.sh`.
- **The microphone is blocked on plain HTTP over LAN.** Browsers allow
  `getUserMedia` only on HTTPS or localhost. Open `http://localhost:8081`, or
  put an HTTPS tunnel in front for a phone.
- **Hugging Face is blocked during the container build.** Build with a mirror:
  `podman build --format docker -f Containerfile -t bingyan-recordit:distroless --build-arg HF_ENDPOINT=https://hf-mirror.com .`
- **The browser shows a stale bundle after a redeploy.** Hard reload
  (Ctrl/Cmd+Shift+R) or clear the site data.
