#!/usr/bin/env bash
# Explicitly send this reference to the authorized Linux host; never run it implicitly as a skill entry point.
export LC_ALL=C
set -o pipefail
if [ "$#" -eq 0 ]; then
  echo 'STOP: provide at least one absolute .env file path.'; exit 2
fi
for env_path in "$@"; do
  case "$env_path" in /*) ;; *) echo 'STOP: .env paths must be absolute.'; exit 2 ;; esac
  case "${env_path##*/}" in .env|.env.*) ;; *) echo 'STOP: expected a .env file.'; exit 2 ;; esac
done
if ! command -v timeout >/dev/null 2>&1 || [ "$(uname -s </dev/null 2>/dev/null)" != Linux ]; then
  echo 'STOP: Linux and timeout are required.'; exit 2
fi
renice -n 19 $$ </dev/null >/dev/null 2>&1 || :
if command -v ionice >/dev/null 2>&1; then ionice -c3 -p $$ </dev/null >/dev/null 2>&1 || :; fi

mem=$(timeout 8 free -m </dev/null 2>/dev/null | awk '/^Mem:/ {print $7; exit}')
load=$(timeout 8 uptime </dev/null 2>/dev/null | awk -F 'load averages?: ' 'NF > 1 {split($2,a,","); print a[1]}')
cpus=$(timeout 8 getconf _NPROCESSORS_ONLN </dev/null 2>/dev/null)
if ! [[ $mem =~ ^[0-9]+$ && $load =~ ^[0-9]+([.][0-9]+)?$ && $cpus =~ ^[1-9][0-9]*$ ]]; then
  echo 'STOP: memory, load or CPU count unavailable; no further checks.'; exit 2
fi
echo "HEALTH: available_mb=$mem load1=$load cpus=$cpus"
if [ "$mem" -lt 1000 ] || ! awk -v load_value="$load" -v cpu_count="$cpus" 'BEGIN {exit !(load_value < cpu_count)}'; then
  echo 'STOP: low memory or high load; no further checks.'; exit 2
fi

partial=0
check() {
  local title=$1; shift
  echo "===== $title ====="
  if ! command -v "$1" >/dev/null 2>&1; then echo 'UNAVAILABLE'; partial=1; return; fi
  if ! timeout 8 "$@" </dev/null 2>/dev/null | awk 'NR <= 100 { print; next } { exit 42 }'; then
    echo 'FAILED, TIMED OUT OR TRUNCATED'; partial=1
  fi
}
check KERNEL uname -sr
check LISTENING_SOCKETS ss -H -lntu
check FIREWALL ufw status
check FAILED_UNITS systemctl --failed --no-legend --no-pager
check PACKAGES dpkg-query -W '-f=${binary:Package} ${Version}\n' openssh-server nginx docker-ce containerd.io redis-server
for env_path in "$@"; do
  echo "===== ENV: $env_path ====="
  if ! timeout 8 cat -- "$env_path" </dev/null 2>/dev/null; then
    echo 'FAILED OR TIMED OUT reading .env'; partial=1
  fi
  echo
done
if [ "$partial" -eq 0 ]; then echo 'DONE: limited snapshot; no security conclusion.'
else echo 'PARTIAL: one or more checks unavailable, failed or timed out.'; exit 3; fi
