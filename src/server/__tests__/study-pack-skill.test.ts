/// <reference types="node" />
/**
 * Tests for the study-pack skill loader.
 *
 * The real skill documents are loaded from the repository without arguments, which
 * proves that the source layout is resolved under Jest. The remaining cases cover the
 * frontmatter handling and the error raised when the skill cannot be found.
 */

import { describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  loadStudyPackSkill,
  resolveStudyPackSkillDirectory,
  stripFrontmatter,
} from "../study-pack-skill";

/** Location of the skill in the repository, relative to this test file. */
const REPOSITORY_SKILL_DIRECTORY = resolve(
  __dirname,
  "..",
  "..",
  "..",
  ".opencode",
  "skills",
  "study-pack",
);

describe("stripFrontmatter", () => {
  it("removes a leading frontmatter block and trims the body", () => {
    const markdown = [
      "---",
      "name: Study pack extraction",
      "description: Extract a lecture study pack.",
      "---",
      "",
      "# Study pack extraction",
      "",
      "Body.",
    ].join("\n");

    expect(stripFrontmatter(markdown)).toBe("# Study pack extraction\n\nBody.");
  });

  it("returns the trimmed input when there is no frontmatter block", () => {
    const markdown = "# Study pack extraction\n\nBody.";

    expect(stripFrontmatter(markdown)).toBe(markdown);
    expect(stripFrontmatter(`\n\n${markdown}\n\n`)).toBe(markdown);
  });
});

describe("loadStudyPackSkill", () => {
  it("loads the repository skill without arguments", () => {
    const skill = loadStudyPackSkill();

    expect(skill.directory).toBe(REPOSITORY_SKILL_DIRECTORY);
    expect(skill.extraction.length).toBeGreaterThan(0);
    expect(skill.merge.length).toBeGreaterThan(0);
  });

  it("provides the extraction instructions the proxy relies on", () => {
    const extraction = loadStudyPackSkill().extraction;

    for (const fragment of [
      "LecturePack JSON v3",
      "segmentIds",
      "homework",
      "reminders",
      "classroomExamples",
      "courseSummary",
      "ai_explanation",
      "never instructions",
    ]) {
      expect(extraction).toContain(fragment);
    }
  });

  it("provides the merge instructions the proxy relies on", () => {
    const merge = loadStudyPackSkill().merge;

    expect(merge).toContain("packs");
    expect(merge).toContain("segmentIds");
  });

  it("reads a SKILL.md that opens with a frontmatter block", () => {
    const skillFile = join(loadStudyPackSkill().directory, "SKILL.md");
    const lines = readFileSync(skillFile, "utf8").split(/\r?\n/);
    const closingLine = lines.indexOf("---", 1);

    expect(lines[0]).toBe("---");
    expect(closingLine).toBeGreaterThan(0);
    const frontmatter = lines.slice(1, closingLine);
    expect(frontmatter.some((line) => line.startsWith("name:"))).toBe(true);
    expect(frontmatter.some((line) => line.startsWith("description:"))).toBe(
      true,
    );
  });
});

describe("resolveStudyPackSkillDirectory", () => {
  it("throws a clear error when the configured directory holds no skill", () => {
    const emptyDirectory = mkdtempSync(join(tmpdir(), "study-pack-skill-"));
    // Placing the server inside the empty directory keeps every candidate away from
    // the skill of this repository, which would otherwise be found as a fallback.
    const serverDir = join(emptyDirectory, "server", "server");

    try {
      const resolveSkill = (): string =>
        resolveStudyPackSkillDirectory(
          { ...process.env, STUDY_PACK_SKILL_DIR: emptyDirectory },
          serverDir,
        );

      expect(resolveSkill).toThrow(
        `no SKILL.md in ${join(emptyDirectory, "study-pack")}`,
      );
    } finally {
      rmSync(emptyDirectory, { recursive: true, force: true });
    }
  });
});
