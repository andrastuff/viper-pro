#!/usr/bin/env bash
# Ekstrak template remotion-viral-news ke direktori kerja + npm ci.
# Usage: bash bootstrap.sh <target-dir>
set -euo pipefail
TPL=/etc/viper/data/templates/remotion-viral-news-v1.tar.gz
SHA=91dd2ddeb796fb0d97a235f232ae86a7eaa1f4b88d9270f4540eb1c14025318c
DEST="${1:?target dir wajib}"
echo "$SHA  $TPL" | sha256sum -c - >/dev/null || { echo "Template hash mismatch" >&2; exit 2; }
if [ -e "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null)" ]; then echo "Target $DEST tidak kosong" >&2; exit 3; fi
mkdir -p "$DEST"
tar -xzf "$TPL" -C "$DEST" --strip-components=1
cd "$DEST"
mkdir -p public/img public/vo public/sfx out
npm ci --no-audit --no-fund
echo "OK template siap di $DEST"
