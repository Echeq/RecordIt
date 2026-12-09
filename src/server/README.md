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

Keys live only in the server process environment. Nothing logs key values or
transcript text. The generated settings token is the one exception: it is
printed once at startup so the operator can enter it in the **Admin token**
field of either API card.

## Modes

- **stub**: no key, no network. Deterministic translation and a deterministic,
  schema-valid study pack. Used by demo replay and the whole test suite.
- **live**: OpenAI-compatible chat completions with `response_format:
  {"type":"json_object"}`. Every returned study pack is validated with
  `validateLecturePack`; malformed output becomes a typed `502`.

## Endpoints

`/v1/translate` and `/v1/study-pack` take JSON bodies (2 MB limit). Unknown
fields, missing fields, empty segment arrays and raw `audio`/`pcm` fields are
rejected. A client-supplied API key is never accepted.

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

Server-side speech-to-text through the OpenAI transcription API. The request
body is the raw audio, not JSON, and it is capped at **10 MB**.

| Header | Required | Value |
| --- | --- | --- |
| `content-type` | yes | `audio/webm`, `audio/mp4`, `audio/ogg` or `audio/wav` |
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

The proxy calls `${OPENAI_BASE_URL}/audio/transcriptions` with the configured
`OPENAI_TRANSCRIBE_MODEL`. The provider key stays in the server process. If
`OPENAI_API_KEY` is missing the endpoint returns `503
transcription_unavailable`; it never falls back to a local or client-side
transcription.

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

`200` returns a LecturePack JSON v1 document (see
`src/domain/lecturepack.ts`): summary with 3-5 key points, 5 glossary entries,
0-2 dates, exactly 12 flashcards, exactly 5 four-option quiz questions,
optional off-topic notes and provenance. Every citation references a real
input segment id.

### `GET|POST|DELETE /v1/settings`

Runtime provider credentials. `GET` is public and returns only the status
projection: `configured`, `baseUrl`, `chatModel`, `transcribeModel`,
`provider`, `source`, and a nested `transcription: { configured, baseUrl }`
summary. It never returns a key.

`POST` accepts the chat credentials (`apiKey`, `baseUrl`, `chatModel`,
`transcribeModel`, `provider`) and the independent transcription credentials
`transcriptionApiKey` and `transcriptionBaseUrl`. An empty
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
  "transcriptionBaseUrl": "https://api.openai.com/v1"
}
```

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
- `transcription` uploads a **0.25 s silent WAV** built in memory to
  `${baseUrl}/audio/transcriptions` with the saved transcription key and model.
  The silent probe checks the key, base URL and model without sending real
  audio; some endpoints reject a zero-byte file, so it sends silence.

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
| 413 | `payload_too_large` | JSON body exceeds 2 MB, or transcribe audio exceeds 10 MB. |
| 502 | `provider_error` / `invalid_provider_response` / `provider_unavailable` | Live provider failed or returned malformed output. |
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
