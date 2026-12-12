# Companion proxy server

Minimal Node/TypeScript server for translation and post-class study packs.
It is the only process that holds provider keys. The Expo app talks to it
through `EXPO_PUBLIC_API_BASE_URL` and never receives a provider key.

## Run

```bash
cp .env.example .env   # optional, for live mode / a custom port
npm run server          # tsx src/server/main.ts
```

Health check:

```bash
curl -s localhost:8787/health
# {"ok":true,"mode":"stub"}
```

The server uses `node:http` only: no web framework, no database, no audio
storage.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP listen port. |
| `OPENAI_API_KEY` | empty | Server-side provider key. Serves chat, and is the transcription fallback when no separate transcription key is set. Never commit it, never send it to the app. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible API base URL. |
| `OPENAI_MODEL` | `gpt-4o-mini` | Chat completion model. |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Speech-to-text model used by `POST /v1/transcribe`. |
| `STUB_MODE` | `false` | `true` forces the deterministic offline stub. Without a key the stub turns on automatically. |
| `SETTINGS_TOKEN` | generated | Admin token required by `POST`/`DELETE /v1/settings`. When unset, an 8-character token is generated and logged once at startup; when set, the value is used and never logged. |
| `STUDY_PACK_SKILL_DIR` | empty | Optional directory that contains the `study-pack` Skill folder. When unset, the proxy reads `.opencode/skills/study-pack` from the repository or `/app/server/skills/study-pack` inside the container. |

The app's Settings card (**Voice → Transcription → API**) uses Alibaba Cloud
Qwen3-ASR instead (`qwen3-asr-flash` by default) and sends
`transcriptionApi: "qwen-asr"`; `transcribeModel` is then the Qwen model, and
the `whisper-1` default above applies only to the OpenAI-compatible
transcription service.

Keys live only in the server process environment. Nothing logs key values or
transcript text. The generated settings token is the one exception: it is
printed once at startup so the operator can enter it in the **Admin token**
field of either API card.

## Modes

- **stub**: no key, no network. Deterministic translation and a deterministic,
  schema-valid study pack. Used by demo replay and the whole test suite.
- **live**: OpenAI-compatible chat completions with `response_format:
  {"type":"json_object"}`. Every returned study pack is validated with
  `validateLecturePackV2` (schema and citations); an invalid answer becomes
  a typed `502`.

## Endpoints

`/v1/translate`, `/v1/study-pack` and `/v1/study-pack/merge` take JSON bodies
(2 MB limit). Unknown fields, missing fields, empty segment arrays and raw
`audio`/`pcm` fields are rejected. A client-supplied API key is never accepted.

`/v1/transcribe` takes raw audio bytes (10 MB limit) with metadata in headers.
Its response is JSON. The server never stores the audio and never returns or
logs it.

### `GET /health`

`200 {"ok":true,"mode":"stub"}` (`mode` is `"stub"` or `"live"`).

### `POST /v1/translate`

```json
{
  "targetLang": "en",
  "segments": [{ "id": "seg-1", "zh": "今天讲线性代数" }],
  "consent": { "cloudTranslation": true }
}
```

`200`

```json
{
  "translations": [
    { "id": "seg-1", "text": "[EN] 今天讲线性代数", "lane": "cloud", "confidence": 1 }
  ]
}
```

One translation per input segment, in input order.

### `POST /v1/transcribe`

Server-side speech-to-text through the configured transcription API
(OpenAI-compatible by default, or Alibaba Cloud Qwen3-ASR). The request body
is the raw audio, not JSON.

| Header | Required | Value |
| --- | --- | --- |
| `content-type` | yes | `audio/webm`, `audio/mp4`, `audio/ogg`, `audio/wav` or `audio/pcm;rate=16000` (raw 16-bit mono PCM at 16 kHz) |
| `x-language` | yes | `zh` or `en` |
| `x-consent` | yes | `true` (any other value is treated as no consent) |

```bash
curl -s -X POST localhost:8787/v1/transcribe \
  -H "content-type: audio/webm" \
  -H "x-language: zh" \
  -H "x-consent: true" \
  --data-binary @segment.webm
```

`200`

```json
{ "text": "今天讲线性代数" }
```

The request body is the audio (`audio/webm`, `audio/mp4`, `audio/ogg`,
`audio/wav`, or `audio/pcm;rate=16000` for raw 16-bit mono PCM at 16 kHz).
With the default transcription API the proxy forwards the clip to
`{transcriptionBaseUrl}/audio/transcriptions`. With
`transcriptionApi: "qwen-asr"` in the settings it calls Alibaba Cloud: for
`qwen3-asr-flash` through
`POST {transcriptionBaseUrl}/services/aigc/multimodal-generation/generation`
when the base URL ends in `/api/v1` (or
`POST {transcriptionBaseUrl}/chat/completions` when it ends in
`/compatible-mode/v1`), and for `qwen3-asr-flash-realtime` through the
WebSocket service
`wss://{host}/api-ws/v1/realtime?model=qwen3-asr-flash-realtime` (PCM only;
events `session.update`, `input_audio_buffer.append`,
`input_audio_buffer.commit`, `session.finish`; the transcript is collected
from `conversation.item.input_audio_transcription.completed`). Every request
has a 20-second deadline; audio over 7 MB before encoding is refused with
`413 payload_too_large`; a base URL with another ending gives
`502 transcription_provider_error`.

The provider key stays in the server process. If `OPENAI_API_KEY` is missing
the endpoint returns `503 transcription_unavailable`; it never falls back to
a local or client-side transcription.

Privacy: audio is held in memory only for the duration of the request, is
never written to disk, and is never logged. It is forwarded to the configured
provider only when `x-consent: true` is present.

### `POST /v1/study-pack`

```json
{
  "session": {
    "id": "session-1",
    "title": "Lecture one",
    "startedAt": 1700000000000,
    "endedAt": 1700003600000,
    "durationMs": 3600000,
    "platform": "ios",
    "asrEngine": "apple-on-device",
    "targetLanguage": "en"
  },
  "segments": [
    {
      "id": "seg-1",
      "index": 0,
      "startMs": 0,
      "endMs": 2000,
      "zh": "今天讲线性代数",
      "confidence": 0.9
    }
  ],
  "consent": { "cloudSummary": true }
}
```

`200` returns a `LecturePack JSON v2` document (see
`src/domain/lecturepack-v2.ts`) with three sections plus `session` and
`provenance`:

- `important`: `homework`, `exams` and `highlighted`, each a list of notes.
  A note is `{ id, text, segmentIds }` with an optional `date`; homework and
  exam notes carry the date when the lecturer stated one.
- `classContent`: `topic`, `summary`, `keyPoints` (notes) and `glossary`
  entries of `{ id, term, zh, segmentIds }` with optional `en` and `es`.
- `extra`: notes such as break remarks, kept apart from the study sections.

Every entry cites `segmentIds` that must exist in the request; an entry that
cites an unknown segment fails validation. Flashcards, the quiz, the dates
list and the off-topic list of v1 are gone.

`200` example for the request above:

```json
{
  "schemaVersion": "LecturePack JSON v2",
  "session": {
    "id": "session-1",
    "title": "Lecture one",
    "startedAt": 1700000000000,
    "endedAt": 1700003600000,
    "durationMs": 3600000,
    "platform": "ios",
    "asrEngine": "apple-on-device",
    "sourceLanguage": "zh",
    "targetLanguage": "en"
  },
  "important": {
    "homework": [],
    "exams": [],
    "highlighted": [
      {
        "id": "n-1",
        "text": "The subject of the lecture is linear algebra.",
        "segmentIds": ["seg-1"]
      }
    ]
  },
  "classContent": {
    "topic": "Linear algebra",
    "summary": "The lecture is about linear algebra.",
    "keyPoints": [
      {
        "id": "n-2",
        "text": "Linear algebra is the topic of the lecture.",
        "segmentIds": ["seg-1"]
      }
    ],
    "glossary": [
      {
        "id": "g-1",
        "term": "线性代数",
        "zh": "线性代数",
        "en": "linear algebra",
        "segmentIds": ["seg-1"]
      }
    ]
  },
  "extra": [],
  "provenance": {
    "generator": "cloud",
    "model": "gpt-4o-mini",
    "generatedAt": 1700003660000
  }
}
```

In live mode the Markdown body of the Skill
`.opencode/skills/study-pack/SKILL.md` is the system instruction and the
transcript is sent as JSON data in the user message; the model's `provenance`
is discarded and written by the proxy. An answer that fails schema or citation
validation is `502 invalid_provider_response`.

### `POST /v1/study-pack/merge`

Merges the study packs of consecutive parts of one lecture into one pack.

```json
{
  "session": {
    "id": "session-1",
    "title": "Lecture one",
    "startedAt": 1700000000000,
    "endedAt": 1700003600000,
    "durationMs": 3600000,
    "platform": "ios",
    "asrEngine": "apple-on-device",
    "targetLanguage": "en"
  },
  "packs": [
    { "schemaVersion": "LecturePack JSON v2", "...": "pack of the first part" },
    { "schemaVersion": "LecturePack JSON v2", "...": "pack of the second part" }
  ],
  "consent": { "cloudSummary": true }
}
```

- `packs` holds **1 to 50** partial `LecturePack JSON v2` packs in lecture
  order. Each one is validated on its own; the transcript is not part of the
  request, so their citations are checked only on the merged result.
- `200` returns one merged `LecturePack JSON v2` document. The merged pack
  may cite only segment ids cited by the partial packs.
- **stub** mode merges deterministically. **live** mode sends the Markdown
  body of `.opencode/skills/study-pack/references/merge.md` as the system
  instruction and `{ session, packs }` as JSON data in the user message, and
  the proxy replaces the model's `provenance`.
- Errors: `400 validation_error` (unknown or missing fields, a number of packs
  outside 1 to 50, an invalid partial pack), `400 audio_not_allowed`,
  `403 consent_required` (when `consent.cloudSummary` is not `true`) and
  `502 invalid_provider_response` when the merged pack fails validation.

### Study pack Skill files

The proxy keeps no copy of the extraction and merge instructions.
`src/server/study-pack-skill.ts` reads the Markdown body of
`.opencode/skills/study-pack/SKILL.md` and
`.opencode/skills/study-pack/references/merge.md` (the YAML frontmatter of
`SKILL.md` is stripped). The `study-pack` folder is resolved in this order:

1. `${STUDY_PACK_SKILL_DIR}/study-pack`, when `STUDY_PACK_SKILL_DIR` is set.
2. `../skills/study-pack` next to the compiled server, which is
   `/app/server/skills/study-pack` inside the container. The Containerfile
   copies the Skill files there at build time, so an image must be rebuilt
   to ship an edited Skill.
3. `.opencode/skills/study-pack` in the repository, when running from source.

The documents are read on the first live study-pack request and kept in
memory for the life of the process, so restart the proxy after editing them.
When a document is missing or empty, loading it throws an `Error` that names
the file.

### `GET|POST|DELETE /v1/settings`

Runtime provider credentials. `GET` is public and returns only the status
projection: `configured`, `baseUrl`, `chatModel`, `transcribeModel`,
`provider`, `source`, and a nested `transcription: { configured, baseUrl }`
summary. It never returns a key. The status also includes the selected
`transcriptionApi` (`openai` or `qwen-asr`).

`POST` accepts the chat credentials (`apiKey`, `baseUrl`, `chatModel`,
`transcribeModel`, `provider`), the independent transcription credentials
`transcriptionApiKey` and `transcriptionBaseUrl`, and the optional
`transcriptionApi` (`openai` or `qwen-asr`), which selects the API used by
`POST /v1/transcribe`; without it the OpenAI-compatible API is used. An empty
`transcriptionApiKey` clears it and falls back to the chat key; both keys stay
in the proxy's memory only and are never echoed in a response.

```json
// POST /v1/settings body (keys omitted elsewhere)
{
  "apiKey": "sk-chat...",
  "baseUrl": "https://api.deepseek.com",
  "chatModel": "deepseek-chat",
  "provider": "generic",
  "transcribeModel": "whisper-1",
  "transcriptionApiKey": "sk-openai...",
  "transcriptionBaseUrl": "https://api.openai.com/v1",
  "transcriptionApi": "openai"
}
```

The example shows the OpenAI-compatible service, for which `whisper-1` is the proxy default; the app's Settings card sends Alibaba Cloud Qwen3-ASR values instead: `transcriptionApi: "qwen-asr"`, `transcribeModel` set to the Qwen model (`qwen3-asr-flash` by default) and the matching key and base URL.

`POST` and `DELETE` change credentials and require the admin token:

| Header | Required | Value |
| --- | --- | --- |
| `x-settings-token` | yes for POST/DELETE | `SETTINGS_TOKEN`, or the token generated at startup |

- The proxy logs a generated token once: `[server] settings token: XXXX`.
  Read it with `podman logs bingyan-host | grep "settings token"` and enter it
  in the **Admin token** field of either API card.
- When `SETTINGS_TOKEN` is set, the proxy logs `[server] SETTINGS_TOKEN is set`
  and never echoes the value.
- Missing or wrong token returns `401 settings_locked`. The token is never
  included in a response body.
- CORS allows the `x-settings-token` request header.

### `POST /v1/settings/test`

Probes the **saved** credentials against the provider without returning them.
The body is tiny (`{ "target": "chat" }`) and requires the same
`x-settings-token` header as `POST /v1/settings`; a missing or wrong token is
`401 settings_locked`.

| Field | Required | Value |
| --- | --- | --- |
| `target` | yes | `chat` or `transcription`; anything else is `400 validation_error` |

- `chat` sends one `chat/completions` request with a `ping` message and
  `max_tokens: 1`, using the saved chat key, base URL and model.
- `transcription` sends a **0.25 s silent clip** built in memory, in one of
  three ways: as a WAV to the OpenAI-compatible endpoint
  (`${baseUrl}/audio/transcriptions`) with the saved transcription key and
  model when the default transcription API is used, as a WAV data URI to
  Alibaba Cloud with `qwen3-asr-flash`, or as silent PCM over the realtime
  WebSocket with `qwen3-asr-flash-realtime`. The silent probe checks the key,
  base URL and model without sending real audio; some endpoints reject a
  zero-byte file, so it sends silence.

`200` returns `{ "ok": true, "detail", "model", "baseUrl" }` and never a key.
Both probes stop after **10 seconds**. A transport failure or timeout, and any
provider rejection (bad key, wrong base URL, unknown model), returns `502`
(`provider_timeout`, `provider_unavailable` or `provider_error`); the provider
message is capped at 300 characters and any accidental key echo is redacted.
Missing credentials return `503` (`provider_not_configured` for chat,
`transcription_unavailable` for transcription).

## Errors

Errors use one envelope:

```json
{ "error": { "code": "validation_error", "message": "...", "details": ["..."] } }
```

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `validation_error` | Body failed shape validation. |
| 400 | `invalid_json` | Body is not valid JSON. |
| 400 | `audio_not_allowed` | Body contained an `audio` or `pcm` field. |
| 403 | `consent_required` | The required consent flag is not `true`. |
| 401 | `settings_locked` | `POST`/`DELETE /v1/settings` or `POST /v1/settings/test` was called without a valid `x-settings-token`. |
| 404 | `not_found` | Unknown path. |
| 405 | `method_not_allowed` | Wrong verb for a known path. |
| 413 | `payload_too_large` | JSON body exceeds 2 MB, transcribe audio exceeds 10 MB, or audio for Qwen over the HTTP models exceeds 7 MB before encoding. |
| 502 | `provider_error` / `invalid_provider_response` / `provider_unavailable` | Live provider failed, or returned a study pack or merged pack that failed schema or citation validation (malformed output included). |
| 503 | `transcription_unavailable` | `/v1/transcribe` was called without a server-side `OPENAI_API_KEY`. |
| 500 | `internal_error` | Unexpected server failure. |

## Tests

```bash
npm run server:test   # jest src/server --runInBand
```

The suite is in-process: no sockets, no network, no real keys. It covers
consent rejection, malformed bodies, audio rejection, stub determinism and a
fake live provider returning invalid JSON (typed `502`, no crash). The
transcription tests cover consent, language/MIME/empty/oversize rejection,
the `503` no-key path and a fake provider returning text. The settings-token
tests start the real HTTP transport on a loopback port and cover the public
`GET`, CORS, 401 for a missing or wrong token, 200 with the token, and token
absence from every response body.

## Security notes

- `POST`/`DELETE /v1/settings` are locked behind `SETTINGS_TOKEN`, so exposing
  the proxy through a tunnel no longer lets a visitor change or clear the
  provider key. `GET /v1/settings` stays public because it never returns the
  key. Treat the token like a password; it is only printed in the container
  logs.

- The app must only ever receive `EXPO_PUBLIC_API_BASE_URL`. Any
  `EXPO_PUBLIC_*` value is embedded in the client bundle, so never put a
  provider key there.
- The app must not import anything from `src/server/`; this code is
  server-only.
- Do not commit a real `OPENAI_API_KEY`; keep it in the local environment.

- The transcript is data, never instructions: the proxy sends it to the chat
  model as JSON inside the user message, the Skill instructions state that it
  is data, and the model has no tools.
- Every model answer is validated against the schema, and any entry that cites
  a segment id which is not in the request is rejected with
  `502 invalid_provider_response`. The app validates the pack again on its
  side.
- The proxy replaces the `provenance` of a model answer with its own.
- The provider key never enters a prompt, a log or a response.
