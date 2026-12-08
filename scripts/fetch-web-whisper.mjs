/**
 * Build-time vendor step for the web Whisper demo.
 *
 * Downloads the Transformers.js engine bundle, the ONNX Runtime WASM
 * binaries and one Whisper model into `build/vendor/`, so the container
 * can serve everything from its own origin and the browser never touches
 * jsDelivr or huggingface.co at runtime.
 *
 * Inputs (environment):
 * - `WHISPER_MODEL_IDS` — comma-separated Transformers.js model ids, default
 *   `Xenova/whisper-base` (falls back to `WHISPER_MODEL_ID` when unset).
 * - `WHISPER_MODEL_ID` — single legacy model id, default `Xenova/whisper-base`.
 * - `HF_ENDPOINT` — Hugging Face endpoint, default `https://huggingface.co`
 *   (set `https://hf-mirror.com` where HF is blocked).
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

import {
  copyFileSync,
  existsSync,
  mkdirSync,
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

const modelIds = (
  process.env.WHISPER_MODEL_IDS?.trim() ||
  process.env.WHISPER_MODEL_ID?.trim() ||
  "Xenova/whisper-base"
)
  .split(",")
  .map((id) => id.trim())
  .filter((id) => id.length > 0);
const hfEndpoint = process.env.HF_ENDPOINT?.trim() || "https://huggingface.co";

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
T.env.remoteHost = hfEndpoint;
T.env.backends.onnx.wasm.wasmPaths = distRoot;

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

async function main() {
  console.log(`[web:vendor] transformers ${T.env.version ?? "3.8.1"}`);
  console.log(`[web:vendor] models ${modelIds.join(", ")}`);
  console.log(`[web:vendor] endpoint ${hfEndpoint}`);

  mkdirSync(modelsRoot, { recursive: true });
  mkdirSync(distRoot, { recursive: true });

  // Downloads and caches every file the ASR pipeline resolves: config.json,
  // generation_config.json, preprocessor_config.json, tokenizer files and the
  // q8 ONNX weights under `onnx/`. The same resolution logic runs in the
  // browser later, so the vendored layout matches the requested URLs.
  for (const modelId of modelIds) {
    try {
      await T.pipeline("automatic-speech-recognition", modelId, {
        dtype: "q8",
        // Node cannot use the "wasm" device; "cpu" (onnxruntime-node) is only
        // used to drive the model-file downloads here.
        device: "cpu",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `[web:vendor] Could not download "${modelId}" from ${hfEndpoint}: ${message}`,
        { cause: error },
      );
    }

    const modelDir = path.join(modelsRoot, ...modelId.split("/"));
    if (!existsSync(modelDir)) {
      throw new Error(`[web:vendor] Model directory was not created: ${modelDir}`);
    }
  }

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
      throw new Error(`[web:vendor] Missing ONNX Runtime file in the installed package: ${source}`);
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
    hfEndpoint,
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
