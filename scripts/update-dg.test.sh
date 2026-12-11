#!/usr/bin/env bash
set -euo pipefail

updater=$(cd "$(dirname "$0")" && pwd -P)/update-dg.sh
# Staging di luar /tmp: eksekusi dari folder sementara memicu audit.tmp_exec (critical) di Sentinel.
repo_root=$(cd "$(dirname "$0")/.." && pwd -P)
mkdir -p "$repo_root/artifacts"
fixture=$(mktemp -d "$repo_root/artifacts/viper-update-test.XXXXXXXX")
trap 'rm -rf -- "$fixture"' EXIT
export VIPER_DG_ROOT="$fixture/dg"
export UPDATE_TEST_LOG="$fixture/calls"
mkdir -p "$VIPER_DG_ROOT" "$fixture/bin"

git init --quiet --initial-branch=main "$fixture/origin"
git -C "$fixture/origin" config user.email "fixture@example.test"
git -C "$fixture/origin" config user.name "Update fixture"
mkdir -p "$fixture/origin/apps/core/scripts"
printf 'process.exit(0);\n' > "$fixture/origin/apps/core/scripts/verify-distribution.mjs"
printf 'old\n' > "$fixture/origin/apps/core/revision"
git -C "$fixture/origin" add .
git -C "$fixture/origin" commit -qm old
git clone -q "$fixture/origin" "$VIPER_DG_ROOT/src"
old=$(git -C "$VIPER_DG_ROOT/src" rev-parse HEAD)
core="$VIPER_DG_ROOT/src/apps/core"
mkdir -- "$core/dist" "$core/node_modules"
printf 'old\n' > "$core/dist/main.js"
printf 'old\n' > "$core/node_modules/version"
printf 'new\n' > "$fixture/origin/apps/core/revision"
git -C "$fixture/origin" commit -qam new
new=$(git -C "$fixture/origin" rev-parse HEAD)

cat > "$fixture/bin/npm" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ $PWD == "$VIPER_DG_ROOT"/.viper-update.*/source/apps/core ]]
[[ $(cat "$VIPER_DG_ROOT/src/apps/core/dist/main.js") == old ]]
case "$1" in
  ci) mkdir node_modules; cp revision node_modules/version ;;
  run) [[ $UPDATE_TEST_CASE != build-failure ]] || exit 8; mkdir dist; cp revision dist/main.js ;;
  prune) [[ $2 == --omit=dev ]] ;;
esac
MOCK
cat > "$fixture/bin/systemctl" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1" in
  stop|start) echo "$1" >> "$UPDATE_TEST_LOG" ;;
  is-active) [[ $2 == --quiet ]] ;;
esac
MOCK
cat > "$fixture/bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ ${!#} == http://127.0.0.1:4400/health/ready ]]
if [[ $UPDATE_TEST_CASE == readiness-failure && $(cat "$VIPER_DG_ROOT/src/apps/core/dist/main.js") == new ]]; then
  printf 503
else
  printf 200
fi
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$fixture/bin/sleep"
chmod +x "$fixture/bin/"*
export PATH="$fixture/bin:$PATH"

assert_build() {
  [[ $(cat "$core/dist/main.js") == "$1" ]]
  [[ $(cat "$core/node_modules/version") == "$1" ]]
  [[ $(git -C "$VIPER_DG_ROOT/src" rev-parse HEAD) == "$2" ]]
}

if UPDATE_TEST_CASE=build-failure bash "$updater"; then exit 1; fi
assert_build old "$old"
[[ ! -e $UPDATE_TEST_LOG ]]
echo "PASS: build failure leaves the live release untouched"

if UPDATE_TEST_CASE=readiness-failure bash "$updater"; then exit 1; fi
assert_build old "$old"
[[ $(cat "$UPDATE_TEST_LOG") == $'stop\nstart\nstop\nstart' ]]
echo "PASS: failed readiness restores the previous checkout and runtime"

: > "$UPDATE_TEST_LOG"
UPDATE_TEST_CASE=success bash "$updater"
assert_build new "$new"
[[ $(cat "$UPDATE_TEST_LOG") == $'stop\nstart' ]]
UPDATE_TEST_CASE=success bash "$updater"
[[ $(cat "$UPDATE_TEST_LOG") == $'stop\nstart' ]]
echo "PASS: ready release remains active and a repeated update is a no-op"

(
  flock 9
  if UPDATE_TEST_CASE=success bash "$updater"; then exit 1; fi
) 9>"$VIPER_DG_ROOT/.update.lock"
echo "PASS: an overlapping update is refused"
