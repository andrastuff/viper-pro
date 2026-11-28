#!/usr/bin/env sh
# Viper Pro: service control + terminal CLI.
#   ./viper status | start | stop | restart [core|ui|all] [--dry-run]
#   ./viper login | run "prompt" [--yes] | chat [--yes] | whoami | logout
# Resolve symlinks so a global `viper` link (ln -s /path/viper ~/.local/bin/viper) works.
SELF="$0"
while [ -L "$SELF" ]; do
  LINK="$(readlink "$SELF")"
  case "$LINK" in /*) SELF="$LINK" ;; *) SELF="$(dirname "$SELF")/$LINK" ;; esac
done
DIR="$(cd "$(dirname "$SELF")" && pwd)"
case "$1" in
  login|logout|whoami|run|chat) exec node "$DIR/scripts/cli.mjs" "$@" ;;
  *) exec node "$DIR/scripts/service.mjs" "$@" ;;
esac
