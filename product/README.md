# Two-Lane Live — Product Requirements

Status: approved for the 7-day hackathon build. This document describes what is
implemented and shipped; anything not listed under "In scope" is out of scope.

## Problem

Many courses at HUST are taught in Chinese, which puts international students at
a disadvantage during the lecture itself. Notes taken after class are often
incomplete, shared slides do not capture what the lecturer said, and a plain
audio recording is not enough: it is long, unsearchable, and still in Chinese.
Students need help in the moment (following the lecture) and after class
(turning the lecture into material they can study).

## Target user

- Primary: HUST international students who attend Chinese-taught lectures and
  need a live language aid plus study material afterwards.
- Secondary: any HUST student who wants a structured study pack from a recorded
  lecture, regardless of language background.

No other user segments, personas, or usage numbers are claimed.

## Product

Two-Lane Live is a consented, one-tap lecture recorder with two simultaneous
reading lanes and a post-class study pack:

1. The student accepts a consent gate, passes preflight checks, and starts
   recording with one tap.
2. The Chinese transcript appears live, segment by segment. Each finalized
   segment gets a translation in the selected target lane, English or Spanish.
   The lane is switched with a toggle; the two translations are never shown at
   the same time.
3. After the lecture, a post-class job turns the finalized transcript into a
   study pack: a summary with key points, a Chinese/English/Spanish glossary,
   exam dates and key information, flashcards, a quiz, and an off-topic bucket.
4. Every generated item cites the transcript segments it came from, and the
   whole pack exports as `LecturePack JSON v1`.

## In scope (MUST)

- A consent gate that records the scopes the student grants before any
  microphone or transcript processing starts.
- One-tap recording with pause, resume, and stop, plus a visible recording
  indicator and elapsed time.
- Live Chinese transcript built from finalized ASR segments, with interim text
  shown while a segment is still being recognized.
- One live target lane, English or Spanish, applied to finalized segments. A
  language toggle retargets already-finalized rows.
- A post-class study pack containing:
  - a summary with 3-5 key points;
  - a glossary with Chinese, English, and Spanish entries;
  - exam dates and key information;
  - 10-20 flashcards;
  - exactly 5 quiz questions, each with four options;
  - an off-topic bucket whose items cite transcript segments.
- Segment-level citations on generated items, and export of the finished pack as
  `LecturePack JSON v1` through the system share sheet.
- Offline demo replay of a fixture lecture, clearly marked with a persistent
  DEMO badge and using no microphone, ASR, or network.
- Recovery paths: iOS 18-25 recognizer restarts with transcript stitching, a
  resumable idempotent study-pack job, and a local extractive pack generator
  when the cloud path is unavailable.
- Visible consent, degraded-state, and pack-provenance labels.

## Out of scope (CUT)

- Simultaneous English and Spanish lanes. The app shows one target lane at a
  time; the other language is reached only by toggling.
- Any on-device LLM dependency. Study packs use the cloud provider or the local
  extractive provider; no language model runs on the phone.
- Cross-session memory or a persistent learner profile. Each session is
  independent.
- Hustoday or Bingyan Open Platform integration. The Bingyan client under
  `src/bingyan` is untouched and unused by the MVP.
- Speaker diarization, transcript editing, an iPad layout, and a web app.
- iOS below 18 and Android below 13. Those versions are unsupported.
- User accounts, cloud sync, and multi-device history.

## Processing policy

| Stage | Where it runs | Behavior | Fallback |
| --- | --- | --- | --- |
| Audio capture | On device | The recorder captures PCM and writes a local audio journal. Raw audio never leaves the device. | Recorder journal and crash reconciliation keep the session state consistent. |
| ASR | On device | iOS 26 uses Apple `SpeechAnalyzer`; Android uses the sherpa-onnx streaming Chinese model; iOS 18-25 uses `expo-speech-recognition` with 45-55 s restarts and tail stitching. | Acknowledge an unavailable engine and offer demo replay; never claim a transcript that was not produced. |
| Translation | On device first | ML Kit translates finalized segments best effort. The policy keeps on-device output while its p95 stays within 2.5 s and confidence is healthy. | Cloud translation through the companion proxy, only with `translation_cloud` consent; otherwise stay on-device or show a degraded label. |
| Study pack | Cloud by default | The companion proxy calls an OpenAI-compatible provider and returns a schema-validated `LecturePack JSON v1`. | If `summary_cloud` consent is denied, the proxy is unreachable, or provider output is invalid after retries, the local extractive provider builds the pack and provenance says `local_extractive`. |
| Export | On device | The validated pack is serialized deterministically and shared as a JSON file. | Export failure is surfaced as a typed error; the pack stays on device. |

Additional rules:

- No raw audio upload. The proxy rejects request bodies containing `audio` or
  `pcm` fields, and request bodies are capped at 2 MB of JSON.
- Provider keys exist only in the server process. The app receives only
  `EXPO_PUBLIC_API_BASE_URL`; it never receives a provider key.
- Consent scopes are `asr` (required for any processing), `translation_cloud`,
  and `summary_cloud`. A missing scope blocks that path rather than silently
  enabling it.
- The translation policy is explicit: on-device first, cloud only with consent
  and connectivity, always labeled by lane.

## Hardware gates

These gates are run by the team on named physical devices. They are the release
criteria for the live path; the demo replay is not a substitute for them. Day
numbers assume a 7-day calendar with Day 7 reserved for buffer and submission
freeze.

| Gate | Day / deadline | Device | Pass condition | Fail action |
| --- | --- | --- | --- | --- |
| G0 | Day 1, end of day | iPhone 15 Pro or newer on iOS 26; Pixel 8/9 or Galaxy S24/S25 on Android 14+ | Development build installs and launches on both devices; a 30-minute screen-off capture completes without a crash or lost session. | Fix the build blocker; if it cannot be fixed by Day 2, submit the demo replay path and state the live path as unverified. |
| G1 | Day 2, end of day | iPhone 15 Pro or newer, iOS 26 | A 60-minute Chinese lecture produces a continuous transcript with no unrecovered gap; ASR WER spot-check is at or below the 30-35% gate. | Cap the live demo at 20 minutes, keep the demo replay as the primary demo, and record the limitation. |
| G2 | Day 3, end of day | Pixel 8/9 or Galaxy S24/S25, Android 14+ | A 30-minute Chinese lecture produces a continuous sherpa-onnx transcript without a crash; ASR WER spot-check is at or below the 30-35% gate. | Mark Android live capture experimental; demo on iOS and keep Android on fixture replay. |
| G3 | Day 4, end of day | Both named devices | A 30-segment sample translates with usable English and Spanish output; translation p95 is at or below 2.5 s; each row shows its lane label. | Require cloud translation for the demo when consent and connectivity allow; otherwise show the on-device degraded label and lower the claim. |
| G4 | Day 5, end of day | Both named devices | A 30-minute transcript produces a pack that passes `validateLecturePack`; every citation points at a real segment; counts match the schema. | Generate the pack with the local extractive provider, mark provenance `local_extractive`, and keep the cloud path out of the demo. |
| G5 | Day 6, end of day | Both named devices | Airplane mode, an app kill during a session or pack job, and a forced cloud timeout all recover: transcript stitching resumes, the pack job resumes without duplicate provider calls, and the local fallback completes. | Disable the affected automatic path in the demo and document the manual recovery step. |

## Decisions

- Expo SDK 58 with Expo Router, strict TypeScript, and Jest.
- Development build only. Expo Go is unsupported because recording, ASR,
  ML Kit translation, SQLite, and sharing are native modules.
- `LecturePack JSON v1` is the export seam. A future Hustoday integration can
  consume the pack without changing the capture pipeline.
- 3 engineers and a 7-calendar-day build, with Day 7 reserved for buffer and
  submission freeze.
- A small local Node proxy is the only holder of provider keys.
- On-device ASR and on-device translation are the default; the cloud is a
  consent-gated enhancement, not a requirement for a usable session.

The shipped interface uses a light Hustoday visual language: a light gray page
background, white rounded cards, a coral primary color, and a four-tab bottom
bar (Schedule, Notes, Tools, Me). This is a visual reference only; the Hustoday
integration remains out of scope. Capture uses the `expo-audio` `AudioStream`
for real int16 PCM and WAV files with background recording enabled, and
pause/resume rotates file parts while `Session.audioPath` tracks the part being
written.

## Success criteria

- Demo replay produces a schema-valid `LecturePack JSON v1` on a clean install,
  with no network and no microphone.
- The live gate run meets the recorded thresholds: ASR WER spot-check at or
  below 30-35%, translation p95 at or below 2.5 s, a schema-valid pack, and
  working recovery for the G5 scenarios.
- Consent, translation lane, degraded state, and pack provenance are visible in
  the UI; a fixture run is never presented as a live lecture.
- Local web transcription quality and latency follow the device and the chosen
  model: a PC with the Accurate `whisper-small` model is fast and more accurate,
  while phones, especially iPhone/Safari, are slower, and the Balanced
  `whisper-base` model or Cloud AI is the safer choice on low-end hardware.
  Cloud AI is the recommended fallback for low-end phones and phone demos.

## User flow

The end-to-end flow, including degraded and recovery branches, is in
[`user-flow.md`](./user-flow.md).
