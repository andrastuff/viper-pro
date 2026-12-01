#!/usr/bin/env sh
# Viper Pro launcher for macOS and Linux: ./launch.sh [--no-open]
# Checks Node, then runs setup on the first start and starts production core + UI.
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node 22.16 or newer from https://nodejs.org, then run this again." >&2
  exit 1
fi
exec node scripts/start.mjs --open "$@"
