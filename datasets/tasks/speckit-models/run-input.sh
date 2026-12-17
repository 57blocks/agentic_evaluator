#!/bin/sh
# run-input.sh <input>: the four steps for one input (<input>.yaml), in order.
# Each step runs every candidate from the same starting tree; sonnet's output
# is then adopted as the next step's starting tree (adopt.sh), so a step that
# is already adopted is not run again. Last, the whole spec once more with
# --reuse: nothing is generated again for the steps, and the chain (sonnet
# throughout against each step's pick) is built and graded.
#
# Needs CLAUDE_CODE_OAUTH_TOKEN and OPENROUTER_API_KEY (the judge).
set -eu
input=$1
here=$(cd "$(dirname "$0")" && pwd)
cd "$here"
# The round starts now: run.sh reuses only runs made after this (REUSE_SINCE),
# so the last whole-spec pass reuses these steps and nothing committed before.
REUSE_SINCE=$(mktemp); export REUSE_SINCE
trap 'rm -f "$REUSE_SINCE"' EXIT
latest() { ls -dt runs/speckit-models-"$input"-2* | head -1; }
set -- specify plan tasks implement ""
while [ -n "$1" ]; do
  step=$1; next=$2; shift
  # Done already when its output has been adopted as the next step's start.
  if [ -n "$next" ] && [ -d "fixture/$next/$input" ]; then continue; fi
  ./run.sh "$input.yaml" --step "$step"
  if [ -n "$next" ]; then ./adopt.sh "$(latest)" "$step" "$next" "$input"; fi
done
./run.sh "$input.yaml"
