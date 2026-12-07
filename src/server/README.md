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
| `OPENAI_API_KEY` | empty | Server-side provider key. Never commit it, never send it to the app. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible API base URL. |
| `OPENAI_MODEL` | `gpt-4o-mini` | Chat completion model. |
| `STUB_MODE` | `false` | `true` forces the deterministic offline stub. Without a key the stub turns on automatically. |

Keys live only in the server process environment. Nothing logs key values or
transcript text.

## Modes

- **stub**: no key, no network. Deterministic translation and a deterministic,
  schema-valid study pack. Used by demo replay and the whole test suite.
- **live**: OpenAI-compatible chat completions with `response_format:
  {"type":"json_object"}`. Every returned study pack is validated with
  `validateLecturePack`; malformed output becomes a typed `502`.

## Endpoints

All request and response bodies are JSON. Unknown fields, missing fields,
empty segment arrays and raw `audio`/`pcm` fields are rejected. A
client-supplied API key is never accepted. Maximum body size is 2 MB.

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
| 404 | `not_found` | Unknown path. |
| 405 | `method_not_allowed` | Wrong verb for a known path. |
| 413 | `payload_too_large` | Body exceeds 2 MB. |
| 502 | `provider_error` / `invalid_provider_response` / `provider_unavailable` | Live provider failed or returned malformed output. |
| 500 | `internal_error` | Unexpected server failure. |

## Tests

```bash
npm run server:test   # jest src/server --runInBand
```

The suite is in-process: no sockets, no network, no real keys. It covers
consent rejection, malformed bodies, audio rejection, stub determinism and a
fake live provider returning invalid JSON (typed `502`, no crash).

## Security notes

- The app must only ever receive `EXPO_PUBLIC_API_BASE_URL`. Any
  `EXPO_PUBLIC_*` value is embedded in the client bundle, so never put a
  provider key there.
- The app must not import anything from `src/server/`; this code is
  server-only.
- Do not commit a real `OPENAI_API_KEY`; keep it in the local environment.
