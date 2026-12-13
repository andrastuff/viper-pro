#!/usr/bin/env bash
# Render MP4 H.264 + thumbnail sebagai unit systemd terpisah (hindari OOM).
# Usage: bash render.sh <project-dir> [concurrency]
set -euo pipefail
DIR="${1:?project dir wajib}"; C="${2:-1}"
UNIT="remotion-render-$(date +%s)"
rm -f "$DIR/out/render.done"
systemd-run --unit="$UNIT" --working-directory="$DIR" bash scripts/render.sh "$C"
echo "UNIT=$UNIT  pantau: $DIR/out/render.done dan $DIR/out/render.log"
