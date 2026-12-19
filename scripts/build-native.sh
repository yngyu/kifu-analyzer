#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
YANEURAOU_DIR="${YANEURAOU_DIR:-}"
OUT_BIN="${OUT_BIN:-${PROJECT_DIR}/packages/server/bin/yaneuraou}"
COMPILER="${COMPILER:-g++}"
JOBS="${JOBS:-$(nproc 2>/dev/null || echo 1)}"
TARGET_CPU="${TARGET_CPU:-}"

if [ -z "${TARGET_CPU}" ]; then
  case "$(uname -m)" in
    x86_64|amd64)
      TARGET_CPU="AVX2"
      ;;
    aarch64|arm64)
      TARGET_CPU="GRAVITON2"
      ;;
    *)
      TARGET_CPU="OTHER"
      ;;
  esac
fi

if ! command -v "${COMPILER}" >/dev/null 2>&1; then
  echo "Error: ${COMPILER} not found." >&2
  exit 1
fi

if [ -z "${YANEURAOU_DIR}" ] || [ ! -f "${YANEURAOU_DIR}/source/Makefile" ]; then
  echo "Error: YaneuraOu source/Makefile not found. Set YANEURAOU_DIR=/path/to/YaneuraOu." >&2
  exit 1
fi

mkdir -p "$(dirname "${OUT_BIN}")"

edition="YANEURAOU_ENGINE_SFNN_ka2_4096_8_64_progress8"

cd "${YANEURAOU_DIR}/source"

make_args=(
  "PYTHON=python3"
  "COMPILER=${COMPILER}"
  "TARGET_CPU=${TARGET_CPU}"
  "YANEURAOU_EDITION=${edition}"
  "EVAL_EMBEDDING=OFF"
  "TARGET=${OUT_BIN}"
)

echo "Building ${edition} -> ${OUT_BIN} (TARGET_CPU=${TARGET_CPU}, COMPILER=${COMPILER}, jobs=${JOBS})..."
make clean "${make_args[@]}"
make -j"${JOBS}" tournament "${make_args[@]}"
chmod +x "${OUT_BIN}"
ls -lh "${OUT_BIN}"
