# syntax=docker/dockerfile:1

# Single-container k8s image:
#   - Native YaneuraOu engine (AVX2 on amd64, GRAVITON2 on arm64)
#   - TuyouraOu 11mini evaluation files baked in (stateless, no PVC needed)
#   - Node.js server serving packages/web (remote mode) + /api/usi WebSocket

ARG YANEURAOU_REPO=https://github.com/yaneurao/YaneuraOu.git
ARG YANEURAOU_REF=78b7d6e75052648aae72de78826a313a47092ce2

# 1. Build native YaneuraOu binary (same Debian base as runtime for glibc/libstdc++ parity)
FROM node:26-slim AS native-builder
WORKDIR /app

ARG TARGETARCH
ARG TARGET_CPU=""
ARG YANEURAOU_REPO
ARG YANEURAOU_REF

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git g++ make python3 \
    && rm -rf /var/lib/apt/lists/*

RUN git init /tmp/YaneuraOu \
    && git -C /tmp/YaneuraOu remote add origin "${YANEURAOU_REPO}" \
    && git -C /tmp/YaneuraOu fetch --depth 1 origin "${YANEURAOU_REF}" \
    && git -C /tmp/YaneuraOu checkout --detach FETCH_HEAD

COPY scripts/build-native.sh ./scripts/build-native.sh
RUN case "${TARGET_CPU}:${TARGETARCH}" in \
      :amd64) RESOLVED_CPU="AVX2" ;; \
      :arm64) RESOLVED_CPU="GRAVITON2" ;; \
      :*) RESOLVED_CPU="OTHER" ;; \
      *) RESOLVED_CPU="${TARGET_CPU}" ;; \
    esac \
    && YANEURAOU_DIR=/tmp/YaneuraOu \
       OUT_BIN=/out/yaneuraou \
       TARGET_CPU="${RESOLVED_CPU}" \
       JOBS="$(nproc)" \
       bash scripts/build-native.sh

# 2. Download & extract TuyouraOu 11mini eval files (arch-independent, run on build host)
FROM --platform=$BUILDPLATFORM debian:bookworm-slim AS eval-fetcher
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl p7zip-full \
    && rm -rf /var/lib/apt/lists/*

COPY scripts/fetch-evals.sh ./scripts/fetch-evals.sh
RUN EVAL_OUT_DIR=/out/eval/mini bash scripts/fetch-evals.sh

# 3. Build shared, server, and web (arch-independent JS/HTML, run on build host)
FROM --platform=$BUILDPLATFORM node:26-slim AS app-builder
WORKDIR /app

RUN npm install -g pnpm@12.29.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/server/package.json ./packages/server/
COPY packages/web/package.json ./packages/web/

RUN pnpm install --frozen-lockfile

COPY packages/shared ./packages/shared
COPY packages/server ./packages/server
COPY packages/web ./packages/web

RUN pnpm --filter @kifu-analyzer/shared build \
    && pnpm --filter @kifu-analyzer/server build \
    && VITE_ENGINE_MODE=remote pnpm --filter @kifu-analyzer/web build \
    && pnpm --filter @kifu-analyzer/server deploy --prod --legacy /prod/server

# 4. Minimal runtime container
FROM node:26-slim AS runtime
WORKDIR /app

COPY --from=native-builder --chown=node:node /out/yaneuraou /app/bin/yaneuraou
COPY --from=eval-fetcher --chown=node:node /out/eval/mini /app/eval/mini
COPY --from=app-builder --chown=node:node /prod/server /app/server
COPY --from=app-builder --chown=node:node /app/packages/web/dist /app/public

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    ENGINE_BIN=/app/bin/yaneuraou \
    EVAL_DIR=/app/eval/mini \
    EVAL_NAME=つようら王11mini \
    STATIC_DIR=/app/public \
    ENGINE_THREADS=2 \
    ENGINE_HASH_MB=256 \
    ENGINE_FV_SCALE=24 \
    ENGINE_MAX_MULTIPV=5 \
    MAX_SESSIONS=4 \
    IDLE_TIMEOUT_MS=300000

USER node
EXPOSE 3000

CMD ["node", "/app/server/dist/index.js"]
