# RecordIt companion server

The server holds provider credentials and serves the web app. The primary local
container is `bingyan-host`, at `http://127.0.0.1:8080/recordit`.

## Start and configure

Run `npm run server` for the development proxy (default port 8787), or follow
[the container guide](../../docs/install-podman.md) for the web app on 8080.
Configure the shared AI provider through RecordIt Settings. PPIO uses
`https://api.ppio.com/openai/v1` and a supported chat model.

Keys entered in Settings stay in server memory. Restarting the server clears
them. Administrators authorize changes with the settings token; a generated
token is printed once in the container logs. Students generating a pack do not
need the administrator token. Shared production credentials can instead be
provided through server environment variables.

API transcription uses Alibaba Cloud Qwen3-ASR, configured in Settings → Voice →
Transcription → API with a separate DashScope key: `qwen3-asr-flash` over HTTP
(DashScope native `https://dashscope.aliyuncs.com/api/v1` or any host ending
`/compatible-mode/v1`) or `qwen3-asr-flash-realtime` over
`wss://<host>/api-ws/v1/realtime`.

| Environment variable | Purpose |
| --- | --- |
| `PORT` / `WEB_ROOT` | Proxy port and optional static web export directory |
| `OPENAI_API_KEY` | Legacy server-environment key for chat, translation, study packs and the OpenAI-compatible `/v1/transcribe` fallback; the app uses the Settings ASR key (Qwen3-ASR) |
| `OPENAI_BASE_URL` / `OPENAI_MODEL` | OpenAI-compatible chat endpoint and model |
| `OPENAI_TRANSCRIBE_MODEL` | Legacy `whisper-1` model for the OpenAI-compatible transcription fallback |
| `SETTINGS_TOKEN` | Administrator token for changing settings |
| `STUB_MODE` | Offline translation/demo mode; a runtime settings key enables live mode |
| `STUDY_PACK_SKILL_DIR` | Optional root containing `study-pack/SKILL.md` |

## Current API

| Endpoint | Behavior |
| --- | --- |
| `GET /health` | Health, current mode and generation time budgets; does not verify paid inference |
| `GET /v1/settings` | Public configuration status, without credential values |
| `POST` / `DELETE /v1/settings` | Change/clear configuration; requires `x-settings-token` |
| `POST /v1/settings/test` | Explicit provider test; may incur provider charges |
| `POST /v1/translate` | Translate consented text using the selected language pair |
| `POST /v1/transcribe` | Transcribe consented 16 kHz mono 16-bit PCM (`content-type: audio/pcm;rate=16000`) with Qwen3-ASR (`qwen3-asr-flash` HTTP or `qwen3-asr-flash-realtime` WebSocket; 5 s buffers, 2 s for realtime); no server-side audio storage |
| `POST /v1/study-pack/v3` | Generate the teaching pack from `session`, `segments`, `consent` |
| `POST /v1/study-pack/v3/merge` | Synthesize partial `packs` with the source session and transcript |

`POST /v1/settings` accepts partial updates. Omitting `apiKey` keeps the current
chat credentials, so a transcription-only body is valid when it carries at
least one of `transcriptionApiKey`, `transcriptionBaseUrl`, `transcriptionApi`
or `transcribeModel`. The ASR card sends exactly those fields:

```json
{
  "transcriptionApiKey": "sk-…",
  "transcriptionBaseUrl": "https://dashscope.aliyuncs.com/api/v1",
  "transcriptionApi": "qwen-asr",
  "transcribeModel": "qwen3-asr-flash"
}
```

Clearing the key sends `transcriptionApiKey: ""`. A body with neither `apiKey`
nor a transcription field returns `400 invalid_credentials`.

Cloud study-pack output is **LecturePack JSON v3**: `courseSummary`, `reminders`,
`classroomExamples`, the exact session metadata and actual provider provenance.
Set `session.studyPackLanguage` to `zh` or `en`, independently of the transcript.
Every content item and worked step cites source `segmentIds`.

The old `/v1/study-pack` and `/v1/study-pack/merge` generation endpoints return
HTTP **410** with `study_pack_version_retired` and the current endpoint names.
The obsolete v2 cloud extraction/merge prompts and model methods were removed.
The v2 data validator remains for offline Basic packs and reading saved records;
it is not a second cloud generation pipeline.

## Reliability and privacy

Generation uses shared, bounded time budgets, upstream cancellation and request
IDs. There is no automatic paid retry after a timeout and no silent Basic
fallback. A failed course keeps its transcript for explicit manual retry. The
one exception is a schema repair, not a timeout retry: a model answer with an
empty `courseSummary.sections` is retried once with a corrective repair prompt,
and if it is still empty the request fails with a 502 that says the transcript
is saved and suggests retrying or choosing On-device Basic.
Provider-only normalization handles safe format variations, including repeated
content IDs; it preserves facts, formulas and citation IDs. Strict schema,
language, source and uncertainty checks still run afterward.

Logs contain request phases, timing, provider status, usage and validation results.
Use `scripts/collect-study-pack-diagnostics.ps1`; it excludes startup tokens,
credential values and classroom text. Cancellation cannot guarantee that the
provider stops calculation or billing.

Keep the local container bound to loopback. A public deployment needs access
control, quotas and rate limits before sharing server credentials with students.
Administrator authorization for settings must remain enabled.

See [the current Study Pack guide](../../docs/study-pack-v3.md) for frontend,
PDF, language, testing and manual acceptance details.
