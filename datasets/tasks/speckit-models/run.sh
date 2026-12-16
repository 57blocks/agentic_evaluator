#!/bin/sh
# run.sh <spec file> [agenteval run options]
#
# Runs the spec from the workspace root and keeps the machine awake. When the
# provider's usage limit cuts trials short (they end as provider errors, void),
# it waits and runs again with --reuse, which keeps every finished trial and
# generates only the ones that never got an answer. Gives up after waiting
# MAX_WAIT_SECONDS in total (default 6 hours).
#
# Needs CLAUDE_CODE_OAUTH_TOKEN in the environment (e.g. from .env.local).
set -u
spec=$1; shift
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
name=$(sed -n 's/^run_name: *//p' "$here/$spec")
max=${MAX_WAIT_SECONDS:-21600}
pause=${RETRY_PAUSE_SECONDS:-1800}
waited=0
cd "$root" || exit 2
mark=$(mktemp)
trap 'rm -f "$mark"' EXIT
while :; do
  caffeinate -i pnpm -s agenteval run "datasets/tasks/speckit-models/$spec" --yes --html --reuse --plain "$@"
  code=$?
  # Only a run this invocation made: an older run's errors are not this one's.
  latest=$(find "$here/runs" -maxdepth 1 -type d -name "$name-2*" -newer "$mark" 2>/dev/null | sort | tail -1)
  echo "run.sh: agenteval exited $code; run: ${latest:-none made}"
  # A chain step cut short is recorded in the chain's own file (e2e-*.json).
  if [ -n "$latest" ] && grep -rqs '"provider_error"' --include='scores.jsonl' --include='trials.partial.jsonl' --include='e2e-*.json' "$latest"; then
    if [ "$waited" -ge "$max" ]; then echo "run.sh: still provider errors after waiting ${waited}s; giving up"; exit 3; fi
    echo "run.sh: provider errors (usage limit?); waiting ${pause}s, then --reuse (waited ${waited}s of ${max}s)"
    caffeinate -i sleep "$pause"
    waited=$((waited + pause))
    continue
  fi
  exit "$code"
done
