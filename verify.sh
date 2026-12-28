#!/bin/sh
# Run from a fresh demo checkout, after Docker Compose starts.
set -eu
cd "$(dirname "$0")"
mkdir -p evidence
run_check() {
  label=$1
  shift
  echo "Running $label"
  if "$@" >"evidence/$label.log" 2>&1; then
    cat "evidence/$label.log"
  else
    cat "evidence/$label.log" >&2
    exit 1
  fi
}
run_check config docker compose config -q
run_check health curl -fsS http://127.0.0.1:4000/health
run_check dependencies npm --prefix backend ci
run_check replay npm --prefix simulator run ai-vs-rule
run_check units node --test backend/scripts/local.test.mjs
if [ "${1:-}" = "--api-only" ]; then
  run_check phase1 npm --prefix backend run test:phase1 -- --api-only
else
  run_check phase1 npm --prefix backend run test:phase1
fi
run_check phase2 npm --prefix backend run test:phase2
run_check dialogs node --test web/tests/confirm-action.test.mjs
run_check recovery npm --prefix backend run test:recovery
if [ "${1:-}" = "--scale" ]; then
  run_check scale npm --prefix simulator run scale
fi
