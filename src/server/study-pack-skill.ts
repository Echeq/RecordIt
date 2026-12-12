/// <reference types="node" />
/**
 * Loader for the study-pack skill.
 *
 * The chat model receives the Markdown body of the skill documents as its system
 * instructions for extracting and merging study packs. OpenCode discovers the same
 * files in `.opencode/skills/study-pack`; this module loads them at runtime, from
 * source and from the container image, so the proxy never keeps a copy of its own.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** The instruction documents of the study-pack skill, ready to be sent to the model. */
export interface StudyPackSkill {
  /** System instructions for extracting a study pack from a lecture transcript. */
  readonly extraction: string;
  /** System instructions for merging the study packs of consecutive lecture parts. */
  readonly merge: string;
  /** Directory the documents were read from. */
  readonly directory: string;
}

const SKILL_DIRECTORY_NAME = "study-pack";
const SKILL_FILE_NAME = "SKILL.md";
const MERGE_FILE_NAME = join("references", "merge.md");

/** A leading YAML frontmatter block: a line `---`, any lines, then a line `---`. */
const FRONTMATTER_BLOCK = /^---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/;

/**
 * Removes a leading YAML frontmatter block (a line `---`, lines, a line `---`) and
 * trims the rest. Returns the trimmed input when there is no frontmatter block.
 */
export function stripFrontmatter(markdown: string): string {
  return markdown.trim().replace(FRONTMATTER_BLOCK, "").trim();
}

/**
 * Returns the first directory that holds the study-pack `SKILL.md`, checking in
 * order `${STUDY_PACK_SKILL_DIR}/study-pack`, `../skills/study-pack` next to the
 * compiled server (container layout) and the repository's
 * `.opencode/skills/study-pack` (running from source).
 *
 * @throws An `Error` naming every candidate when none of them holds the file.
 */
export function resolveStudyPackSkillDirectory(
  env: NodeJS.ProcessEnv = process.env,
  serverDir: string = __dirname,
): string {
  const configuredRoot = env.STUDY_PACK_SKILL_DIR;
  const checked: string[] = [];
  if (configuredRoot !== undefined) {
    checked.push(resolve(configuredRoot, SKILL_DIRECTORY_NAME));
  }
  checked.push(
    resolve(serverDir, "..", "skills", SKILL_DIRECTORY_NAME),
    resolve(serverDir, "..", "..", ".opencode", "skills", SKILL_DIRECTORY_NAME),
  );

  const found = checked.find((candidate) =>
    existsSync(join(candidate, SKILL_FILE_NAME)),
  );
  if (found !== undefined) {
    return found;
  }

  const named =
    configuredRoot === undefined
      ? [`\${STUDY_PACK_SKILL_DIR}/${SKILL_DIRECTORY_NAME}`, ...checked]
      : checked;
  throw new Error(
    `Study pack skill directory not found: no ${SKILL_FILE_NAME} in ${named.join(", ")}`,
  );
}

/**
 * Loads the study-pack instruction documents from `directory`, or from the first
 * directory found by {@link resolveStudyPackSkillDirectory} when none is given.
 *
 * @throws An `Error` when a document is missing or unreadable, or has an empty body.
 */
export function loadStudyPackSkill(directory?: string): StudyPackSkill {
  const resolvedDirectory = directory ?? resolveStudyPackSkillDirectory();
  return {
    extraction: readDocument(
      join(resolvedDirectory, SKILL_FILE_NAME),
      stripFrontmatter,
    ),
    merge: readDocument(
      join(resolvedDirectory, MERGE_FILE_NAME),
      (markdown) => markdown,
    ),
    directory: resolvedDirectory,
  };
}

/** Reads one skill document and returns its trimmed body, which must not be empty. */
function readDocument(
  fileName: string,
  toBody: (markdown: string) => string,
): string {
  let raw: string;
  try {
    raw = readFileSync(fileName, "utf8");
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Study pack skill document is missing or unreadable: ${fileName} (${reason})`,
    );
  }

  const body = toBody(raw).trim();
  if (body === "") {
    throw new Error(`Study pack skill document has an empty body: ${fileName}`);
  }
  return body;
}
