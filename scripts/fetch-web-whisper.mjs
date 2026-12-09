/**
 * Build-time vendor step for the web Whisper demo.
 *
 * Downloads the Transformers.js engine bundle, the ONNX Runtime WASM
 * binaries and one or more Whisper models into `build/vendor/`, so the
 * container can serve everything from its own origin and the browser never
 * touches jsDelivr or huggingface.co at runtime.
 *
 * Inputs (environment):
 * - `WHISPER_MODEL_IDS` — comma-separated Transformers.js model ids, default
 *   `Xenova/whisper-base` (falls back to `WHISPER_MODEL_ID` when unset).
 * - `WHISPER_MODEL_ID` — single legacy model id, default `Xenova/whisper-base`.
 * - `HF_ENDPOINT` — primary Hugging Face endpoint, default
 *   `https://huggingface.co`. When a download fails the script retries the
 *   same path against `https://hf-mirror.com`.
 *
 * Reproducibility:
 * - Every model is fetched at a pinned revision (commit SHA) from
 *   `MODEL_REVISIONS`; there is no floating `main`.
 * - Each URL gets three attempts with exponential backoff (200 ms, 800 ms,
 *   2000 ms) before the next endpoint is tried.
 * - `scripts/web-vendor.lock.json` stores `{ size, sha256 }` per model file.
 *   The first run writes it; later runs verify every downloaded file and fail
 *   loudly on a size or hash mismatch. Commit the lock whenever a model
 *   revision changes.
 *
 * Output layout (relative to `build/vendor/`):
 * - `models/<modelId>/…` — every file the browser pipeline requests
 *   (config, tokenizer, preprocessor, ONNX weights).
 * - `transformers.min.js` — the browser engine bundle (served at
 *   `/vendor/transformers.min.js`, the URL the loader requests).
 * - `dist/ort-wasm-simd-threaded*.js|.wasm` — the ONNX Runtime WASM binaries
 *   (served under `/vendor/dist/`, the loader's `wasmPaths`).
 * - `manifest.json` — model id, endpoint, versions and the vendored files.
 *
 * The script fails loudly with the exact fetch error when a download fails.
 * Run through `npm run web:vendor`.
 */

import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const vendorRoot = path.resolve(repoRoot, "build", "vendor");
const modelsRoot = path.resolve(vendorRoot, "models");
const distRoot = path.resolve(vendorRoot, "dist");
const lockPath = path.resolve(here, "web-vendor.lock.json");

/**
 * Pinned Hugging Face revisions (commit SHAs) per model. Never point these at
 * a branch: a floating `main` is what made clean builds non-reproducible.
 * Resolve a revision with:
 *   curl -s https://huggingface.co/api/models/<model> | jq -r .sha
 */
const MODEL_REVISIONS = {
  "Xenova/whisper-base": "64da57285918e20ea79ea5c88eed7197933abaa8",
  "Xenova/whisper-small": "2d67713f236afa48a18992566e7647f6ca848e13",
};

const modelIds = (
  process.env.WHISPER_MODEL_IDS?.trim() ||
  process.env.WHISPER_MODEL_ID?.trim() ||
  "Xenova/whisper-base"
)
  .split(",")
  .map((id) => id.trim())
  .filter((id) => id.length > 0);

const primaryEndpoint =
  process.env.HF_ENDPOINT?.trim() || "https://huggingface.co";
const MIRROR_ENDPOINT = "https://hf-mirror.com";
// Primary first, then the mirror; `Set` drops the mirror when it is already
// the primary (e.g. HF_ENDPOINT=https://hf-mirror.com on a blocked network).
const endpoints = [...new Set([primaryEndpoint, MIRROR_ENDPOINT])];

const ATTEMPTS_PER_ENDPOINT = 3;
// Exponential backoff used between attempts (and before the next endpoint).
const BACKOFF_MS = [200, 800, 2000];

/** @type {typeof import("@huggingface/transformers")} */
const T = await import("@huggingface/transformers");

// Point the library at our vendor tree: the model files land in
// `build/vendor/models/<modelId>/` (the FileCache key equals the request
// URL, so cacheDir and localModelPath share the same layout), which is
// exactly the layout the browser loader reads with
// `env.localModelPath = "/vendor/models/"`.
T.env.localModelPath = modelsRoot;
T.env.cacheDir = modelsRoot;
T.env.allowLocalModels = true;
T.env.allowRemoteModels = true;
T.env.backends.onnx.wasm.wasmPaths = distRoot;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function listFilesRecursive(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function sha256File(file) {
  const hash = createHash("sha256");
  return new Promise((resolve, reject) => {
    const stream = createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function revisionFor(modelId) {
  const revision = MODEL_REVISIONS[modelId];
  if (!revision) {
    console.warn(
      `[web:vendor] warning: no pinned revision for "${modelId}"; using "main" (not reproducible)`,
    );
    return "main";
  }
  return revision;
}

/**
 * Download one model's files at its pinned revision, trying each endpoint in
 * order. The library still owns the file-resolution logic (which config,
 * tokenizer, preprocessor and quantized ONNX files the pipeline needs); we
 * only control the remote host, the pinned revision and the retry policy.
 */
async function fetchModel(modelId) {
  const revision = revisionFor(modelId);
  // Keep the filesystem cache key stable (`<model>/<file>`), but make every
  // remote URL point at the immutable revision. Passing `revision` to the
  // pipeline would nest files under `models/<model>/<sha>/`, which the
  // browser loader does not look in.
  T.env.remotePathTemplate = `{model}/resolve/${revision}/`;

  let lastError;
  for (let endpointIndex = 0; endpointIndex < endpoints.length; endpointIndex++) {
    const endpoint = endpoints[endpointIndex];
    const isLastEndpoint = endpointIndex === endpoints.length - 1;

    for (let attempt = 1; attempt <= ATTEMPTS_PER_ENDPOINT; attempt++) {
      T.env.remoteHost = endpoint;
      try {
        const pipe = await T.pipeline("automatic-speech-recognition", modelId, {
          dtype: "q8",
          // Node cannot use the "wasm" device; "cpu" (onnxruntime-node) is
          // only used to drive the model-file downloads here.
          device: "cpu",
        });
        await pipe.dispose();
        console.log(
          `[web:vendor] ${modelId}: fetched revision ${revision.slice(0, 12)} from ${endpoint} (attempt ${attempt})`,
        );
        return;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        console.warn(
          `[web:vendor] ${modelId}: ${endpoint} attempt ${attempt}/${ATTEMPTS_PER_ENDPOINT} failed: ${message}`,
        );
        const hasAnotherAttempt = attempt < ATTEMPTS_PER_ENDPOINT;
        const hasAnotherEndpoint = !isLastEndpoint;
        if (hasAnotherAttempt || hasAnotherEndpoint) {
          const delay = BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)];
          await sleep(delay);
        }
      }
    }
  }

  const detail =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(
    `[web:vendor] Could not download "${modelId}" (revision ${revision}) from ${endpoints.join(" or ")}: ${detail}`,
    { cause: lastError },
  );
}

function readLock() {
  if (!existsSync(lockPath)) {
    return null;
  }
  return JSON.parse(readFileSync(lockPath, "utf8"));
}

function modelIdForRelativePath(rel) {
  const parts = rel.split("/");
  return parts.length >= 2 ? parts.slice(0, 2).join("/") : parts[0];
}

function printModelSummary(files, mode) {
  const groups = new Map();
  for (const file of files) {
    const modelId = modelIdForRelativePath(file.rel);
    const group = groups.get(modelId) ?? { count: 0, bytes: 0 };
    group.count += 1;
    group.bytes += file.size;
    groups.set(modelId, group);
  }
  for (const [modelId, group] of groups) {
    console.log(
      `[web:vendor] ${modelId}: ${group.count} files, ${(group.bytes / (1024 * 1024)).toFixed(1)} MB ${mode}`,
    );
  }
}

/**
 * Hash the downloaded model files and compare them with the committed lock.
 * With no lock, write one; with a lock, any missing, extra, resized or
 * rewritten file is a hard failure so a drifting model never ships silently.
 */
async function verifyModels() {
  const files = existsSync(modelsRoot)
    ? listFilesRecursive(modelsRoot).map((file) => {
        const rel = path.relative(modelsRoot, file).split(path.sep).join("/");
        return { abs: file, rel, size: statSync(file).size };
      })
    : [];
  files.sort((a, b) => a.rel.localeCompare(b.rel));

  const current = {};
  for (const file of files) {
    current[file.rel] = { size: file.size, sha256: await sha256File(file.abs) };
  }

  const lock = readLock();
  if (lock) {
    for (const modelId of modelIds) {
      const expected = revisionFor(modelId);
      const recorded = lock.models?.[modelId];
      if (recorded && recorded !== expected) {
        throw new Error(
          `[web:vendor] ${modelId}: lock pins revision ${recorded}, script now pins ${expected}. Update scripts/web-vendor.lock.json deliberately.`,
        );
      }
    }

    for (const file of files) {
      const entry = lock.files?.[file.rel];
      if (!entry) {
        throw new Error(
          `[web:vendor] "${file.rel}" is not in ${path.basename(lockPath)}. The model files changed; review them and regenerate the lock.`,
        );
      }
      if (entry.size !== file.size) {
        throw new Error(
          `[web:vendor] ${file.rel}: size mismatch (lock ${entry.size} bytes, got ${file.size}).`,
        );
      }
      if (entry.sha256 !== current[file.rel].sha256) {
        throw new Error(
          `[web:vendor] ${file.rel}: sha256 mismatch (lock ${entry.sha256}, got ${current[file.rel].sha256}).`,
        );
      }
    }

    for (const [rel, entry] of Object.entries(lock.files ?? {})) {
      if (!modelIds.includes(modelIdForRelativePath(rel))) {
        continue;
      }
      if (!current[rel]) {
        throw new Error(
          `[web:vendor] ${rel}: locked file is missing (expected ${entry.size} bytes).`,
        );
      }
    }

    console.log(
      `[web:vendor] ${path.basename(lockPath)} verified: ${files.length} model files match size + sha256`,
    );
    printModelSummary(files, "verified");
    return;
  }

  const models = {};
  for (const modelId of modelIds) {
    models[modelId] = revisionFor(modelId);
  }
  const nextLock = {
    _comment:
      "Generated by scripts/fetch-web-whisper.mjs. Commit this file and only edit it by re-running the script at a pinned revision.",
    version: 1,
    models,
    files: current,
  };
  writeFileSync(lockPath, `${JSON.stringify(nextLock, null, 2)}\n`);
  console.log(
    `[web:vendor] wrote ${path.basename(lockPath)}: ${files.length} model files across ${Object.keys(models).length} model(s)`,
  );
  printModelSummary(files, "locked");
}

async function main() {
  console.log(`[web:vendor] transformers ${T.env.version ?? "3.8.1"}`);
  console.log(`[web:vendor] models ${modelIds.join(", ")}`);
  console.log(
    `[web:vendor] endpoints ${endpoints.join(" -> ")} (${ATTEMPTS_PER_ENDPOINT} attempts each)`,
  );

  mkdirSync(modelsRoot, { recursive: true });
  mkdirSync(distRoot, { recursive: true });

  // Downloads and caches every file the ASR pipeline resolves: config.json,
  // generation_config.json, preprocessor_config.json, tokenizer files and the
  // q8 ONNX weights under `onnx/`. The same resolution logic runs in the
  // browser later, so the vendored layout matches the requested URLs.
  for (const modelId of modelIds) {
    await fetchModel(modelId);

    const modelDir = path.join(modelsRoot, ...modelId.split("/"));
    if (!existsSync(modelDir)) {
      throw new Error(
        `[web:vendor] Model directory was not created: ${modelDir}`,
      );
    }
  }

  // Fail before copying the engine if any downloaded model drifts from the
  // committed checksums.
  await verifyModels();

  // Engine bundle goes to the vendor root so the loader's
  // `/vendor/transformers.min.js` URL resolves; ONNX Runtime WASM binaries go
  // under `dist/` (the loader's `wasmPaths`). Both are copied from the
  // installed devDependency. The web bundle never imports the package; these
  // files are served statically at `/vendor/…`. The packages' exports maps
  // hide `package.json`, so resolve the entry point and use its directory.
  const transformersDist = path.dirname(
    require.resolve("@huggingface/transformers"),
  );
  const ortWebDist = path.dirname(require.resolve("onnxruntime-web"));

  const ortFiles = [
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.wasm",
    "ort-wasm-simd-threaded.jsep.mjs",
    "ort-wasm-simd-threaded.jsep.wasm",
  ];

  const engineFiles = ["transformers.min.js"];
  for (const name of engineFiles) {
    copyFileSync(path.join(transformersDist, name), path.join(vendorRoot, name));
  }
  for (const name of ortFiles) {
    const source = path.join(ortWebDist, name);
    if (!existsSync(source)) {
      throw new Error(
        `[web:vendor] Missing ONNX Runtime file in the installed package: ${source}`,
      );
    }
    copyFileSync(source, path.join(distRoot, name));
  }

  const files = [
    ...listFilesRecursive(modelsRoot),
    ...listFilesRecursive(distRoot),
  ]
    .map((file) => {
      const rel = path.relative(vendorRoot, file).split(path.sep).join("/");
      return { path: rel, bytes: statSync(file).size };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  const manifest = {
    // Every vendored model id; the Settings local-model selector picks one.
    modelIds,
    // Back-compat: the first id is the default the app loads.
    modelId: modelIds[0],
    hfEndpoint: primaryEndpoint,
    transformersVersion: T.env.version ?? "3.8.1",
    generatedAt: new Date().toISOString(),
    files,
  };
  writeFileSync(
    path.join(vendorRoot, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  console.log(
    `[web:vendor] done: ${files.length} files, ${(totalBytes / (1024 * 1024)).toFixed(1)} MB -> ${vendorRoot}`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
