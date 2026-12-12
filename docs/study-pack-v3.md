# RecordIt Study Pack v3

## Current behavior

The primary local app runs at `http://127.0.0.1:8080/recordit` in `bingyan-host`.
Port 18082 is an optional preview of the same current implementation. Cloud AI
generation uses one v3 pipeline for recordings, transcript imports and the CLI.
The former v2 cloud prompts/model methods were removed; the old HTTP endpoints
return 410 and identify the v3 endpoints. Offline Basic remains an explicit,
separate extractive mode. Saved v2-format data stays readable.

Enter through **Tools → RecordIt**. The hub offers Record now, Saved, Import
transcript, Settings and Credits. RecordIt no longer duplicates its entry in Me;
the Me tab only shows the shared team credits. The interface supports English
and Chinese; study-pack output language is selected independently for each
course.

## Teaching content

LecturePack JSON v3 has three content groups:

- **Course Summary**: connected explanations, with each idea explained once.
- **Homework & Exam Reminders**: concise assigned work, actual requirements and
  dates. Announced homework deadlines and exam dates are highlighted.
- **Classroom Examples**: source-supported problems, methods, necessary steps,
  full formulas and supported answers.

The skill aims for a capable classmate's natural voice, affirmative explanations
and gentle transitions. Pending dates are stated briefly when announced as
pending. Necessary mathematical conditions and actual uncertainty remain.
Length is guided by lesson duration/content density, without cutting formulas or
required reasoning. A 30–60 minute Chinese lecture targets roughly 1,200–1,800
characters of teaching prose, excluding formulas, reminders and metadata.
Chunk synthesis uses one whole-course budget and consolidates repeated ideas.

The runtime reads `.opencode/skills/study-pack/SKILL.md` and `references/merge.md`
for each generation. Merge receives the full common contract plus synthesis
instructions. There are no separate legacy cloud skill documents.

## Data, exports and credentials

Each transcript import creates a separate saved course. The original text,
language and timing remain intact. Export Transcript JSON from the Transcript
tab and reimport it when moving between browser origins. Port 18082 and 8080,
and `localhost` versus `127.0.0.1`, have separate browser storage. Keep existing
site data when changing the application version.

The Study pack tab exports PDF with matching teaching cards, formulas and date
highlights. On the web, complete the browser print/save dialog. Native PDF
sharing requires a rebuilt development client and real-device acceptance.

Provider credentials belong to the server. Settings changes require an admin
token; generating a student pack does not. Runtime credentials disappear on a
server/container restart. Configure the primary 8080 instance again after
replacing its container. Public deployment additionally needs access controls,
quotas and rate limits.

## Generation reliability

- Shared health/extraction/merge/overall budgets; bounded upstream fetches.
- Actual elapsed time, chunk progress, cancel and explicit manual retry.
- No silent Cloud-to-Basic fallback and no automatic retry of timed-out paid calls.
- One corrective retry when `courseSummary.sections` comes back empty. If the
  repair retry is still empty, the request fails with *The AI returned a study
  pack with no sections. Your transcript is saved; retry, or choose On-device
  Basic.* and no empty pack is saved.
- Stop never hangs: the server ASR adapter spends up to 12 s draining its
  upload queue, the session hook allows 15 s for transcription stop, and a pack
  read that finds no transcript segments yet is retried once after 1.2 s.
- Safe normalization of omitted checklist fields and repeated local content IDs.
- Strict source IDs, schema, language, uncertainty and complete-step validation.
- Failure preserves the transcript and any previous completed pack.

Models can still return truncated, invalid or incomplete content. Provider speed,
availability and teaching quality require real-model acceptance; mock tests do
not establish those properties.

## Build and acceptance

Run `scripts/podman-check.ps1` from PowerShell for typecheck, lint, all tests,
server tests, server compilation and web export. It invokes a mounted LF shell
script, avoiding Windows PowerShell 5.1 nested-quote corruption.

`scripts/podman-preview.ps1` builds current source into a fresh image with the
cached development dependencies. Existing containers are left running until
explicitly replaced. No AI request is made by either script.

For manual acceptance, test a short transcript first, then the unchanged
45-minute calculus fixture, Chinese and English output, and a genuinely long
multi-chunk course. Inspect mathematical meaning, prose, announcements, cancel,
failure/retry, persistence, PDF and Transcript JSON import/export. Repeat narrow
mobile-width and native-device checks. Automated coverage uses mock providers;
manual paid inference is an explicit operator action.
