#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
YANEURAOU_DIR="${YANEURAOU_DIR:-}"
EMSDK_DIR="${EMSDK_DIR:-}"
OUT_DIR="${OUT_DIR:-${PROJECT_DIR}/packages/web/public/engine}"
JOBS="${JOBS:-1}"

if [ -n "${EMSDK_DIR}" ] && [ -f "${EMSDK_DIR}/emsdk_env.sh" ]; then
  # shellcheck source=/dev/null
  source "${EMSDK_DIR}/emsdk_env.sh" >/dev/null
fi

if ! command -v em++ >/dev/null 2>&1; then
  echo "Error: em++ not found. Set EMSDK_DIR or activate emsdk first." >&2
  exit 1
fi

if [ -z "${YANEURAOU_DIR}" ] || [ ! -f "${YANEURAOU_DIR}/source/Makefile" ]; then
  echo "Error: YaneuraOu source/Makefile not found. Set YANEURAOU_DIR=/path/to/YaneuraOu." >&2
  exit 1
fi

mkdir -p "${OUT_DIR}"

edition="YANEURAOU_ENGINE_SFNN_ka2_4096_8_64_progress8"
out_name="yaneuraou"
target_js="${OUT_DIR}/${out_name}.js"

cd "${YANEURAOU_DIR}/source"

make_args=(
  "PYTHON=python3"
  "COMPILER=em++"
  "TARGET_CPU=WASM"
  "YANEURAOU_EDITION=${edition}"
  "EVAL_EMBEDDING=OFF"
  "TARGET=${target_js}"
  "EM_EXPORT_NAME=YaneuraOu"
  "EM_INITIAL_MEMORY_SIZE=167772160"
  "LIBS=-s PTHREAD_POOL_SIZE=8"
)

echo "Building ${edition} -> ${target_js} (WASM, jobs=${JOBS})..."
make clean "${make_args[@]}"
make -j"${JOBS}" tournament "${make_args[@]}"
ls -lh "${OUT_DIR}/${out_name}".*
