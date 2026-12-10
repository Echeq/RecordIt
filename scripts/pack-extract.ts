/**
 * pack:extract: run the study-pack Skill on a saved transcript.
 *
 * Usage: npm run pack:extract -- <transcript.json> [--local]
 *
 * The command reports its own result as text and as an exit code; this
 * wrapper only prints the one and returns the other.
 */

import {
  PACK_EXTRACT_USAGE,
  parsePackExtractArgs,
  runPackExtract,
} from "../src/features/study-pack/cli";

async function main(): Promise<number> {
  const args = parsePackExtractArgs(process.argv.slice(2));
  if ("error" in args) {
    console.log(`${args.error}\n${PACK_EXTRACT_USAGE}`);
    return 1;
  }

  const result = await runPackExtract({
    filePath: args.filePath,
    mode: args.mode,
  });
  console.log(result.output);
  return result.exitCode;
}

main().then(
  (exitCode) => {
    process.exitCode = exitCode;
  },
  (error: unknown) => {
    // `runPackExtract` reports its own failures; this only guards the wrapper.
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
