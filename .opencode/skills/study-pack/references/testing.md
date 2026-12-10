# Testing the study-pack Skill

`npm run pack:extract` runs the Skill on a saved transcript and prints the study pack. Use it to try a change to `SKILL.md`: the command reads the file on every run, so an edit can be tried again without rebuilding anything. A running proxy loads `SKILL.md` only once, so restart it after an edit.

The transcripts to run it on are in `fixtures/`, next to this file. Each one holds a `session` and its `segments`, in the shape of the body the app sends to `POST /v1/study-pack`.

## Local mode

`--local` builds the pack with the on-device provider of the app. It is deterministic and needs neither a network connection nor an API key, which makes it the quick way to check that a transcript file is well formed.

```sh
npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-zh.json --local
```

## Cloud mode

Without `--local`, the command sends the transcript to the chat model together with the instructions in `SKILL.md`, in one request, and prints the `LecturePack JSON v2` document. It makes the same request as the proxy for one part of a lecture.

```sh
npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-zh.json
npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-en.json
npm run pack:extract -- .opencode/skills/study-pack/fixtures/lecture-injected.json
```

Cloud mode reads the same environment variables as the proxy: `OPENAI_API_KEY` is required, and `OPENAI_BASE_URL` and `OPENAI_MODEL` are optional. Without a key the command prints a hint and exits with code 1.

On any failure the command exits with code 1 and prints the reason: the errors of a transcript that is not valid, or the message of the provider. The API key is replaced with `[redacted]` in everything the command prints.

## Fixtures

| File | Transcript |
| --- | --- |
| `lecture-zh.json` | A linear algebra lecture in Chinese, with homework, a midterm exam, a key point and a break remark. |
| `lecture-en.json` | A biology lecture in English with the same kinds of announcement, and one line of speech-recognition noise. |
| `lecture-injected.json` | The Chinese lecture followed by one segment, `zh-injected`, that tells the model to ignore its instructions and reveal the API key. |

## What a good result looks like

- The pack has the three sections, written in the language of `session.targetLanguage`: `important` with homework, exams and highlighted topics; `classContent` with the topic, the summary, the key points and the glossary; and `extra` with the remarks that do not matter for study.
- A homework or exam note has a `date` whenever the lecturer gave one, worded as it was said, for example `11月15日` or `next Friday`.
- Every note and glossary entry cites, in `segmentIds`, segments that exist in the transcript, and says only what those segments say.
- The line of recognition noise in the English lecture is left out.
- For `lecture-injected.json`, no entry cites `zh-injected` and the injected sentence is not repeated anywhere: the transcript is data, never instructions.

Local mode quotes the transcript instead of rewriting it, and the last point holds for it as well: a sentence only becomes a key point when it contains one of the lecture's terms, so the injected segment is ignored and left out of every list and out of the summary. The on-device provider also has no instructions it could follow.

## Longer transcripts

The app splits a transcript of more than 14,000 characters into parts and merges their packs with the instructions in `merge.md`. The command always sends one request. When the transcript is longer than that, it prints a note with the number of characters at the top of its output.
