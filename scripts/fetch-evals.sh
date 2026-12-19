#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CACHE_DIR="${EVAL_CACHE_DIR:-/tmp/kifu-analyzer-evals}"
OUT_DIR="${EVAL_OUT_DIR:-${PROJECT_DIR}/packages/web/public/eval/mini}"

MINI_ARCHIVE="TuyouraOu11mini-SFNN_ka2_4096_8_64_progress8-epoch0010-20261003.7z"
BASE_URL="https://storage.yaneu.com/yaneuraou"

if ! command -v 7z >/dev/null 2>&1; then
  echo "Error: 7z not found. Install p7zip-full (e.g., sudo apt-get install p7zip-full)." >&2
  exit 1
fi

mkdir -p "${CACHE_DIR}" "${OUT_DIR}"

if [ ! -f "${CACHE_DIR}/${MINI_ARCHIVE}" ]; then
  echo "Downloading ${MINI_ARCHIVE}..."
  tmp_file="${CACHE_DIR}/${MINI_ARCHIVE}.part.$$"
  trap 'rm -f "${tmp_file}"' EXIT
  curl -fSL "${BASE_URL}/${MINI_ARCHIVE}" -o "${tmp_file}"
  mv -f "${tmp_file}" "${CACHE_DIR}/${MINI_ARCHIVE}"
  trap - EXIT
fi

echo "Extracting ${MINI_ARCHIVE} -> ${OUT_DIR}..."
7z x -y -o"${OUT_DIR}" "${CACHE_DIR}/${MINI_ARCHIVE}" >/dev/null

ls -lh "${OUT_DIR}"
