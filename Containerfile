# syntax=docker/dockerfile:1
# Two-stage build for the web demo.
#
# Stage 1 exports the Expo web build and compiles the TypeScript companion
# proxy. Stage 2 is distroless: it carries only the static export and the
# compiled server. Native mobile modules are not part of this image.

# Base images are pinned by digest so a rebuild always starts from the same
# layers (the tag is kept only for readability). Refresh both digests in one
# deliberate commit, then re-run the container build.
FROM docker.io/library/node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS builder
WORKDIR /app

ENV CI=1 \
    EXPO_NO_TELEMETRY=1

# Web Whisper vendoring: which Transformers.js models to bake into the image
# and which Hugging Face endpoint to fetch them from. The script retries the
# same path against https://hf-mirror.com when the primary endpoint fails, so
# the default stays https://huggingface.co; override HF_ENDPOINT to start from
# the mirror on networks where huggingface.co is blocked. WHISPER_MODEL_IDS
# ships both model sizes so the Settings local-model selector works offline;
# WHISPER_MODEL_ID stays the build-compatible default.
ARG WHISPER_MODEL_ID=Xenova/whisper-base
ARG WHISPER_MODEL_IDS=Xenova/whisper-base,Xenova/whisper-small
ARG HF_ENDPOINT=https://huggingface.co
ENV WHISPER_MODEL_ID=${WHISPER_MODEL_ID} \
    WHISPER_MODEL_IDS=${WHISPER_MODEL_IDS} \
    HF_ENDPOINT=${HF_ENDPOINT}

# Install from the lockfile before copying sources so dependency layers cache.
# --ignore-scripts keeps native builds (sharp -> node-gyp) out of the build.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY . .

# The web demo records from the real microphone and uses the browser Web
# Speech API. The companion proxy is same-origin, and its provider stays in
# deterministic stub mode unless OPENAI_API_KEY + STUB_MODE=false are supplied.
ENV EXPO_PUBLIC_MOCK_MODE=false \
    EXPO_PUBLIC_API_BASE_URL=

RUN npm run export:check
RUN npm run server:build
# Vendor the Whisper engine bundle, ONNX Runtime WASM binaries and both models
# into build/vendor; served from the container's own origin at /vendor/*.
# Runs after `COPY . .` so the committed scripts/web-vendor.lock.json is
# available and every model file is checked against its pinned sha256.
RUN npm run web:vendor

FROM gcr.io/distroless/nodejs22-debian12:nonroot@sha256:13593b7570658e8477de39e2f4a1dd25db2f836d68a0ba771251572d23bb4f8e

WORKDIR /app

# The Expo export becomes /app/web; the compiled server becomes /app/server
# (its entry point is /app/server/server/main.js). The study-pack Skill
# documents (.opencode/skills) become /app/server/skills, where the compiled
# server reads them as the chat model's instructions. The vendored Whisper
# engine + model become /app/web/vendor (same-origin /vendor/*).
COPY --from=builder /app/dist /app/web
COPY --from=builder /app/server-build /app/server
COPY --from=builder /app/.opencode/skills /app/server/skills
COPY --from=builder /app/build/vendor /app/web/vendor

ENV PORT=8080 \
    WEB_ROOT=/app/web \
    STUB_MODE=true \
    NODE_ENV=production

EXPOSE 8080

# Distroless has no shell, so the healthcheck must use the exec form.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["server/server/main.js"]
