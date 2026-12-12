# Local Whisper model options

In **Local mode** the web build transcribes speech in the browser with Whisper
through Transformers.js. Two model sizes are shipped, both from the same
multilingual Whisper family: they cover Chinese and English, differ only in
size, and are selected on the device, not on the server.

| Option | Model id | Parameters | Quantized size |
| --- | --- | --- | --- |
| Balanced | `Xenova/whisper-base` | 74M | ~50 MB (q8) |
| Accurate | `Xenova/whisper-small` | 244M | ~250 MB (q8) |

Both models are vendored into the shipped app's own origin (`/vendor/…`), so
they are available offline after the page assets load and there is no first-use
download, CDN request or Hugging Face fetch.

## Trade-offs

| Aspect | Balanced (`whisper-base`) | Accurate (`whisper-small`) |
| --- | --- | --- |
| Parameters | 74M | 244M |
| Quantized size | ~50 MB (q8) | ~250 MB (q8) |
| Accuracy | Acceptable for clear lecture speech. More errors with technical jargon, background noise and unfamiliar accents. | Notably better recognition, with fewer hallucinations and fewer repeated phrases. |
| Speed | About 1-3 s per 5 s segment on a desktop CPU. | 2-4x slower than base on CPU; the gap narrows when WebGPU is available. |
| Memory | Light; loads comfortably in a browser tab. | Demanding; may fail to load on low-end phones with limited memory. |
| Best for | Mobile, demos and low-end hardware. | Desktops, technical English lectures and the final demo. |

## Recommendations

- **Desktop:** choose **Accurate** (`whisper-small`) for better transcripts.
- **Phone:** choose **Balanced** (`whisper-base`) or switch to **Cloud AI**. A
  low-end phone may not have the memory for the small model, and Cloud AI keeps
  the heavy compute off the device.

Both options:

- are multilingual and handle Chinese and English;
- ship with the app, so they work offline once the page and assets are cached;
- apply the same Simplified Chinese bias through the Chinese session
  `initial_prompt`;
- apply to the next recording, because the model is loaded when a session
  starts;
- are stored per device, so each browser remembers its own choice.

## How to change the model

1. Open **RecordIt → Settings**.
2. Select **On-device** as the processing mode. The **Local model** card is
   shown only for On-device mode, and only on the web build.
3. Pick **Balanced (base, ~50 MB)** or **Accurate (small, ~250 MB)**.

The choice is saved in this browser's `localStorage` and applies to the next
recording; it does not change a session that is already running. It is a
device-only preference: it is never sent to the proxy and no API key is
involved.

## Build-time controls

| Control | Default | Purpose |
| --- | --- | --- |
| `WHISPER_MODEL_IDS` | `Xenova/whisper-base,Xenova/whisper-small` | Comma-separated model ids vendored into the image/`build/vendor`. The container ships both by default so the Settings selector works offline. Trim the list to one model to reduce the image size. |
| `WHISPER_MODEL_ID` | `Xenova/whisper-base` | Legacy single-model id, used only when `WHISPER_MODEL_IDS` is unset. Kept for build compatibility. |
| `EXPO_PUBLIC_WEB_WHISPER_MODEL` | `Xenova/whisper-base` | Runtime override/default model id for the in-browser pipeline. The per-device Settings choice passes an explicit vendored id, so normally the selector wins; use this variable to pin a default for a deployment. |

A build that vendors only one model still builds, but the other option in
Settings fails at session start with `Local Whisper engine is missing vendor
model files on this origin.` Keep both ids in `WHISPER_MODEL_IDS` unless the
image size matters more than the selector.

```sh
podman build --format docker -f Containerfile \
  --build-arg WHISPER_MODEL_IDS=Xenova/whisper-base \
  -t bingyan-recordit:distroless .
```

See [container.md](container.md) for the full vendor layout and build commands.

## Where the compute happens

| Mode | Compute | Network | Notes |
| --- | --- | --- | --- |
| Local | The user's device CPU/GPU (WASM, with WebGPU when available) | None after the page and assets load | Audio never leaves the device; no key. Speed follows the hardware. |
| Cloud AI | The companion proxy and the provider API | Yes | Recommended for low-end phones: the device only records and uploads PCM buffers (5 s by default, 2 s with the realtime model). |

Local quality and latency therefore depend on both the device and the chosen
model. A desktop with the small model is the strongest local setup; a phone is
better served by the base model or by Cloud AI.

## PPIO chat models

When **Translation + Study Pack → API** uses the **PPIO** provider, the chat
model selector shows the exact model ids. Prices are CNY per million tokens
(Mt) from the PPIO pricing page (Dec 2026):

| Model id | Input | Output |
| --- | --- | --- |
| `zai-org/autoglm-phone-9b-multilingual` | ¥0.25/Mt | ¥1/Mt |
| `tencent/hy4-flash` | ¥0.5/Mt | ¥2/Mt |
| `zai-org/glm-5.3-flash` | ¥0.8/Mt | ¥2.8/Mt |

The PPIO base URL is `https://api.ppio.com/openai/v1` and is auto-filled under
the card's **Advanced** toggle (collapsed by default). The proxy appends
`/chat/completions`, so the full endpoint is
`https://api.ppio.com/openai/v1/chat/completions`. Stored `.../openai` and
legacy `https://api.ppinfra.com/v3/openai` values are normalized to the v1
base URL on load.

## Local Whisper vs API transcription model

The **Voice → Transcription** group has two modes. They differ in where the
model runs, what it costs, and which model ids are available.

| | Local (in-browser Whisper) | API (Alibaba Cloud Qwen3-ASR) |
| --- | --- | --- |
| Runs on | The user's device (WASM/WebGPU) | The companion proxy and Alibaba Cloud Model Studio (Bailian) |
| Cost | Free — no key, no per-minute billing | Paid per audio minute by Alibaba Cloud |
| Models | `whisper-base` (Balanced) or `whisper-small` (Accurate) | `qwen3-asr-flash` (default), `qwen3-asr-flash-realtime`, or Custom |
| Audio leaves the device | No | Yes — each PCM buffer is uploaded (5 s by default, 2 s with the realtime model) |
| Credentials | None | Its own Alibaba Cloud API key, model and admin token from **Voice → Transcription → API** |

**API transcription model options:**

- `qwen3-asr-flash` — the default model. Each 5-second buffer is sent to
  Alibaba Cloud as one request.
- `qwen3-asr-flash-realtime` — the realtime service. The app sends 2-second
  buffers so rows appear sooner; each finalized row still feeds translation and
  the study pack unchanged.
- **Custom** — another model id that Alibaba Cloud Bailian accepts. The
  selector reveals a free-text field for the id.

API transcription has **its own Alibaba Cloud API key**, set in the ASR API
card under **Voice → Transcription → API**. It is independent of the chat
provider configured under **Translation + Study Pack → API**, so a DeepSeek or
PPIO chat key can be paired with a separate Alibaba Cloud transcription key.
Chat and transcription are two independent credential cards, each with its own
**Save** button and status line; changing one never touches the other. The ASR
API card also has **Test connection**, which verifies the saved Alibaba Cloud
key and model with a 0.25 s silent clip. See
[Transcription key](ai-setup.md#transcription-key) for the steps and prices.

### Where to put the API transcription key

1. Open **RecordIt → Settings** and set **Voice → Transcription** to **API**.
   The ASR API card appears.
2. Paste an **Alibaba Cloud API key** into the key field and pick a
   **Transcription model** (`qwen3-asr-flash`, the default,
   `qwen3-asr-flash-realtime` or **Custom**). The **Base URL** is under the
   card's **Advanced** toggle and is auto-filled.
3. Enter the **Admin token** from the proxy logs
   (`podman logs bingyan-host | grep "settings token"`) and press **Save**.
4. The card shows **Transcription API: Configured** once the proxy accepts the
   key. The key lives in the proxy's memory only and is never returned.

The chat provider's key (under **Translation + Study Pack → API**) is separate
and is not reused for transcription.

The cloud transcription option in the app is **Alibaba Cloud Model Studio
(Bailian, Qwen3-ASR)**. The proxy still accepts an OpenAI-compatible
transcription service for advanced users, but the card does not offer it. The
full setup, with prices, is described in
[Transcription key](ai-setup.md#transcription-key).
