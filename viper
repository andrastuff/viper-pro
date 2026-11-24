#!/usr/bin/env sh
# Viper Pro service control on macOS and Linux: ./viper status | start | stop | restart [core|ui|all] [--dry-run]
exec node "$(dirname "$0")/scripts/service.mjs" "$@"
