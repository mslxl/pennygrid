#!/usr/bin/env bash
# `nsh run` on the app, with the data to start from: `--empty` or `--demo`
# pick an entry of their own, anything else goes to `nsh run`.
set -euo pipefail

app="$(cd "$(dirname "$0")/.." && pwd)"
entry="$app"
args=()
for arg in "$@"; do
  case "$arg" in
    --empty | --demo)
      if [ "$entry" != "$app" ]; then
        echo "dev: choose one of --empty and --demo" >&2
        exit 2
      fi
      entry="$app/dev-${arg#--}.tsx"
      ;;
    *) args+=("$arg") ;;
  esac
done
exec nsh run "$entry" ${args[@]+"${args[@]}"}
