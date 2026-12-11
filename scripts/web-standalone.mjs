/**
 * Build and serve the real web app with npm alone, without a container.
 *
 * `npm run web:standalone` runs three steps:
 * 1. Export the Expo web app to `dist/` with the two settings the container
 *    build uses: `EXPO_PUBLIC_API_BASE_URL` empty, so the app calls the proxy
 *    on its own origin, and `EXPO_PUBLIC_MOCK_MODE=false`, so the app records
 *    from the real microphone. The script sets both itself, because a `.env`
 *    file copied from `.env.example` holds the development values instead.
 * 2. Run `npm run web:vendor`, which downloads the Transformers.js engine, the
 *    ONNX Runtime WASM files and the Whisper models into `build/vendor/`.
 * 3. Copy `build/vendor` into `dist/vendor`, so the proxy serves the app and
 *    the files the local transcription needs from one origin.
 *
 * `npm run web:standalone:serve` (argument `--serve`) runs the same three steps
 * and then starts the proxy (`npm run server`) with `WEB_ROOT=dist`. It listens
 * on `PORT` (default 8080). Ctrl+C, a SIGTERM request or a closed terminal
 * stops the proxy together with this script.
 *
 * Every other environment variable (`WHISPER_MODEL_IDS`, `HF_ENDPOINT`,
 * `OPENAI_API_KEY`, ...) is passed through to the steps unchanged.
 */

import { spawn } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { createServer, get } from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Start of every line this script prints itself. */
const TAG = "[web:standalone]";

const EXPORT_COMMAND = "npx expo export --platform web --output-dir dist";
const VENDOR_COMMAND = "npm run web:vendor";
const SERVE_COMMAND = "npm run server";

const SERVE_MODE = process.argv.includes("--serve");
const STEP_COUNT = SERVE_MODE ? 4 : 3;

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const exportDir = path.join(repoRoot, "dist");
const vendorDir = path.join(repoRoot, "build", "vendor");

/** Port of the proxy when `PORT` is not set. */
const DEFAULT_PORT = 8080;
/** How long the proxy gets to answer its first `GET /health`. */
const START_TIMEOUT_MS = 60_000;
const HEALTH_POLL_MS = 300;
/** How long the proxy gets to stop after a request before it is killed. */
const STOP_TIMEOUT_MS = 5_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Prints the one line that announces a step. */
function step(message) {
  console.log(`${TAG} ${message}`);
}

/** Reports a failure; the process then ends with exit code 1. */
function fail(message) {
  console.error(`${TAG} error: ${message}`);
  process.exitCode = 1;
}

/**
 * Runs one shell command in the repository root and resolves when it ends
 * with exit code 0. `shell: true` is what makes `npx` and `npm` work on
 * Windows too, where they are `npx.cmd` and `npm.cmd`.
 */
function run(command, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd: repoRoot,
      env,
      shell: true,
      stdio: "inherit",
    });
    child.once("error", (error) => {
      reject(new Error(`Could not start "${command}": ${error.message}`));
    });
    child.once("close", (code, signal) => {
      const reason =
        signal === null ? `exit code ${code}` : `signal ${signal}`;
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`"${command}" stopped with ${reason}.`));
      }
    });
  });
}

/** Exports the web app, fetches the vendor files and adds them to `dist`. */
async function build() {
  step(`step 1/${STEP_COUNT}: exporting the web app to dist (${EXPORT_COMMAND})`);
  await run(EXPORT_COMMAND, {
    ...process.env,
    EXPO_PUBLIC_API_BASE_URL: "",
    EXPO_PUBLIC_MOCK_MODE: "false",
    EXPO_NO_TELEMETRY: "1",
  });
  if (!existsSync(path.join(exportDir, "index.html"))) {
    throw new Error("dist/index.html is missing after the export step.");
  }

  step(
    `step 2/${STEP_COUNT}: downloading the Whisper engine and models into build/vendor (${VENDOR_COMMAND})`,
  );
  await run(VENDOR_COMMAND);
  if (!existsSync(vendorDir)) {
    throw new Error(`build/vendor is missing after ${VENDOR_COMMAND}.`);
  }

  step(`step 3/${STEP_COUNT}: copying build/vendor into dist/vendor`);
  // Remove the copy of an earlier build first, so `dist/vendor` holds exactly
  // what the vendor step downloaded.
  const vendorCopy = path.join(exportDir, "vendor");
  rmSync(vendorCopy, { recursive: true, force: true });
  cpSync(vendorDir, vendorCopy, { recursive: true });

  if (!SERVE_MODE) {
    console.log("Serve it with: npm run web:standalone:serve");
  }
}

/** The port for the proxy: `PORT` from the environment, or 8080. */
function resolvePort() {
  const raw = (process.env.PORT ?? "").trim();
  if (raw.length === 0) {
    return DEFAULT_PORT;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a number from 1 to 65535, got "${raw}".`);
  }
  return port;
}

/** True when another program already listens on the port. */
function portIsInUse(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", (error) => resolve(error.code === "EADDRINUSE"));
    probe.listen(port, () => probe.close(() => resolve(false)));
  });
}

/** Starts the proxy (`npm run server`) with `WEB_ROOT=dist` and the port. */
function startProxy(port) {
  return spawn(SERVE_COMMAND, {
    cwd: repoRoot,
    env: { ...process.env, WEB_ROOT: "dist", PORT: String(port) },
    shell: true,
    stdio: "inherit",
    // On POSIX the proxy leads its own process group, so a stop request can
    // reach `npm run server` and every process it started. Windows has no
    // process groups; there Ctrl+C reaches everything on the shared console.
    detached: process.platform !== "win32",
  });
}

/** Sends a signal to the proxy and to every process it started. */
function signalProxy(child, signal) {
  try {
    if (process.platform === "win32") {
      child.kill(signal);
    } else {
      // A negative id addresses the whole process group.
      process.kill(-child.pid, signal);
    }
  } catch {
    // The proxy is already gone.
  }
}

/** True when `GET /health` on the port answers with a success status. */
function proxyAnswers(port) {
  return new Promise((resolve) => {
    const request = get(
      { host: "127.0.0.1", port, path: "/health", timeout: 2_000 },
      (response) => {
        const status = response.statusCode ?? 0;
        response.destroy();
        resolve(status >= 200 && status < 300);
      },
    );
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

/** Starts the proxy and keeps this script running until the proxy stops. */
async function serve(port) {
  step(
    `step ${STEP_COUNT}/${STEP_COUNT}: starting the proxy (WEB_ROOT=dist PORT=${port} ${SERVE_COMMAND})`,
  );
  const child = startProxy(port);

  // Exit code of the stop request in progress; `null` while nothing stops.
  let stopCode = null;
  // Becomes true once the proxy answered `GET /health`.
  let running = false;
  // Kills a proxy that ignores the stop request; set when one is made.
  let killTimer = undefined;

  // Asks the proxy to stop.
  const requestStop = (exitCode, signal) => {
    stopCode = exitCode;
    signalProxy(child, signal);
    clearTimeout(killTimer);
    killTimer = setTimeout(
      () => signalProxy(child, "SIGKILL"),
      STOP_TIMEOUT_MS,
    );
  };

  // This script ends as soon as the proxy is gone.
  child.once("exit", (code) => {
    clearTimeout(killTimer);
    // Without a stop request, a proxy that goes away is a failure unless it
    // exited cleanly by itself.
    if (stopCode === null && code !== 0) {
      fail(
        running
          ? "The proxy stopped unexpectedly."
          : "The proxy stopped before it answered GET /health.",
      );
    }
    process.exit(stopCode ?? (code === 0 ? 0 : 1));
  });

  // Ctrl+C, a termination request or a closed terminal stop the proxy first;
  // this script ends when the proxy is gone (see above). The exit code is the
  // usual 128 + signal number.
  const exitCodeFor = (signal) => 128 + os.constants.signals[signal];
  process.once("SIGINT", () => requestStop(exitCodeFor("SIGINT"), "SIGINT"));
  process.once("SIGTERM", () =>
    requestStop(exitCodeFor("SIGTERM"), "SIGTERM"),
  );
  process.once("SIGHUP", () =>
    requestStop(exitCodeFor("SIGHUP"), "SIGTERM"),
  );

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!(await proxyAnswers(port))) {
    if (Date.now() > deadline) {
      fail(
        `The proxy did not answer GET /health within ${START_TIMEOUT_MS / 1000} seconds.`,
      );
      requestStop(1, "SIGTERM");
      return;
    }
    await sleep(HEALTH_POLL_MS);
  }
  running = true;
  console.log(`RecordIt is running at http://localhost:${port}`);
}

async function main() {
  // Checked before the build, so a taken port is reported within seconds.
  const port = SERVE_MODE ? resolvePort() : 0;
  if (SERVE_MODE && (await portIsInUse(port))) {
    throw new Error(
      `Port ${port} is already in use. Stop the program that uses it, or choose another port with PORT=<number>.`,
    );
  }

  await build();
  if (SERVE_MODE) {
    await serve(port);
  }
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
