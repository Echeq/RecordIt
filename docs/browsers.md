# Browser support

RecordIt is a web-first demo. This page records which browsers have actually
been exercised and which have not. Only the browsers in the **Tested** table may
be described as supported. Everything else is untested.

## Tested

| Browser | Platform | Version | Local Whisper | Microphone | Loading / start / pause / stop | Cloud proxy (stub) | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Brave (Chromium) | Linux desktop | Recent Brave (Chromium) desktop; exact version not recorded | Verified | Verified | Verified | Verified | Linux desktop check. Served from the local distroless container on `http://localhost:8080`. |
| Brave (Chromium) | Windows desktop | Exact version not recorded | Verified | Verified | Verified | Verified | Windows desktop check on 2026-12-12; no issues found. |
| Google Chrome | Windows desktop | Exact version not recorded | Verified | Verified | Verified | Verified | Windows desktop check on 2026-12-12; no issues found. |
| Chromium | Windows desktop | Exact version not recorded | Verified | Verified | Verified | Verified | Windows desktop check on 2026-12-12; no issues found. |

All four rows were exercised end to end, on Linux (Brave) and Windows (Brave,
Google Chrome, Chromium); exact browser versions were not recorded.

"Cloud proxy (stub)" means the browser reached the companion proxy and the
settings/translation stub path responded. It is not a claim about every provider
or about real provider latency.

## NOT tested yet

The following browsers have **not** been tested. They may work, but these are
untested surfaces: do not claim support for them.

- Microsoft Edge
- Firefox desktop
- Safari on macOS
- Safari on iOS
- Chrome on Android
- Samsung Internet
- Opera
- Any other mobile browser

If a demo or a review needs one of these, run the checklist below first and
update this page with the result.

## Known constraints

- **Microphone requires HTTPS or localhost.** Browsers only expose
  `getUserMedia` in a secure context. `http://localhost:8080` works;
  `http://<lan-ip>:8080` loads the UI but never shows the mic prompt. Use an
  HTTPS tunnel for a phone.
- **WebGPU is optional.** When WebGPU is available the pipeline probes it; if
  the probe fails it retries on WASM with a freshly imported engine. No browser
  requires WebGPU to run.
- **ORT proxy-worker support varies.** In-browser Whisper runs ONNX Runtime in
  proxy (worker) mode with one thread unless the page is cross-origin isolated.
  Worker availability and cross-origin isolation differ across browsers and are
  not guaranteed.
- **Web Speech fallback is opt-in and browser-dependent.** Setting
  `EXPO_PUBLIC_WEB_ASR=browser` selects the browser `SpeechRecognition` /
  `webkitSpeechRecognition` adapter. It is not the default and its availability,
  accuracy and network behavior depend on the browser and platform.
- **iOS Safari worker/AudioWorklet limitations are expected.** Local Whisper
  relies on an AudioWorklet and worker-based inference; iOS Safari has tighter
  worker, memory and audio constraints, so phone demos should use Cloud AI.
- **Cloud transcription uses its own Alibaba Cloud (Bailian) credentials set in
  Voice → Transcription → API, independent of the chat provider.** With
  **Voice → Transcription → API**, `POST /v1/transcribe` uses the separate
  Transcription API key and base URL, so any chat provider can be paired with
  Alibaba Cloud Qwen3-ASR transcription.
- **API transcription is independent of browser support.** The server path posts
  segments to the proxy and does not use the browser's speech stack.

## Test checklist

Promote a browser from **NOT tested** to **Tested** only after all five steps:

1. Serve the web demo on `http://localhost:8080` (container) or through an
   HTTPS tunnel, and open it in the target browser.
2. Confirm the shell loads: Schedule/Notes placeholder, **Tools → RecordIt**, and
   the RecordIt hub with Record now, Saved and Settings.
3. In **Local** mode, start a short recording and confirm the mic prompt, the
   loading steps, a few transcript rows, and pause/resume/stop.
4. In **Cloud AI**, set a provider and the admin token, run a short session, and
   confirm proxy translation plus a clear typed error when the proxy is
   unreachable. Confirm `GET /v1/settings` works without the token.
5. Record the browser name, platform, exact version, date and pass/fail per
   column in the **Tested** table above.
