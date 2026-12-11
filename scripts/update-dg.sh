#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(cd "${VIPER_DG_ROOT:-/etc/viper}" && pwd -P)
repo="$root/src"
core="$repo/apps/core"
unit=viper-core
stage=
previous=
target=
publishing=0

exec 9>"$root/.update.lock"
if ! flock -n 9; then
  echo "A Viper update is already running." >&2
  exit 1
fi

ready() {
  local status
  status=$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4400/health/ready) || return 1
  [[ $status == 200 ]] && systemctl is-active --quiet "$unit"
}

wait_ready() {
  local attempt
  for ((attempt=0; attempt<30; attempt++)); do
    if ready; then return 0; fi
    sleep 2
  done
  return 1
}

restore_build() {
  local part
  for part in dist node_modules; do
    if [[ -e "$stage/previous/$part" ]]; then
      if [[ -e "$core/$part" ]]; then mv -- "$core/$part" "$stage/failed-$part" || return 1; fi
      mv -- "$stage/previous/$part" "$core/$part" || return 1
    fi
  done
}

rollback() {
  local current
  systemctl stop "$unit" || return 1
  current=$(git -C "$repo" rev-parse HEAD) || return 1
  if [[ $current == "$target" ]]; then
    git -C "$repo" reset --keep "$previous" || return 1
  elif [[ $current != "$previous" ]]; then
    return 1
  fi
  restore_build && systemctl start "$unit" && wait_ready
}

finish() {
  local status=$?
  trap - EXIT INT TERM
  if (( status != 0 && publishing )); then
    echo "Viper update failed. Restoring previous build." >&2
    if ! rollback; then
      echo "Rollback did not reach readiness. Recovery files: $stage" >&2
      exit "$status"
    fi
  fi
  if [[ $stage == "$root"/.viper-update.* && -d "$stage" ]]; then rm -rf -- "$stage"; fi
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

assert_checkout() {
  [[ $(git -C "$repo" symbolic-ref --short HEAD) == main ]]
  [[ -z $(git -C "$repo" status --porcelain --untracked-files=no) ]]
}

assert_checkout
previous=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" fetch origin refs/heads/main
target=$(git -C "$repo" rev-parse FETCH_HEAD)
git -C "$repo" merge-base --is-ancestor "$previous" "$target"
if [[ $target == "$previous" ]] && ready; then
  echo "Viper is ready on $target."
  exit 0
fi

stage=$(mktemp -d "$root/.viper-update.XXXXXXXX")
mkdir -- "$stage/source" "$stage/previous"
git -C "$repo" archive "$target" | tar -x -C "$stage/source"
(
  cd "$stage/source/apps/core"
  npm ci --no-audit --no-fund
  npm run build
  npm prune --omit=dev --no-audit --no-fund
  node scripts/verify-distribution.mjs
  test -s dist/main.js
)
assert_checkout
[[ $(git -C "$repo" rev-parse HEAD) == "$previous" ]]
test -d "$core/dist" && test -d "$core/node_modules"

publishing=1
systemctl stop "$unit"
git -C "$repo" merge --ff-only "$target"
for part in dist node_modules; do
  mv -- "$core/$part" "$stage/previous/$part"
  mv -- "$stage/source/apps/core/$part" "$core/$part"
done
# Record publication after installing the matching source checkout for build-awareness.
touch -- "$core/dist/main.js"
systemctl start "$unit"
wait_ready
publishing=0
echo "Viper is ready on $target."
