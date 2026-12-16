#!/bin/sh
# adopt.sh <run-dir> <step> <next-step> <input>: adopt sonnet's output of
# <step> as references/<step>/<input> and as the next step's starting tree. Keeps the project and spec-kit's per-project
# state; drops the harness's own files and the spec-kit snapshot (the agent
# lays that back). Refuses a trial that did not succeed, and touches nothing
# unless everything it needs is there.
set -e
run=$1; step=$2; next=$3; input=$4
src="$run/checks/sonnet-5-5__${input}__t0"
[ -d "$src" ] || { echo "no trial dir $src" >&2; exit 1; }
grep -s '"candidate": *"sonnet-5-5"' "$run/scores.jsonl" | grep -q '"task_outcome": *"success"' \
  || { echo "sonnet-5-5 did not succeed on $step in $run (see scores.jsonl); not adopted" >&2; exit 1; }
for f in .specify/feature.json .specify/memory/constitution.md; do
  [ -f "$src/$f" ] || { echo "$src/$f is missing; not adopted" >&2; exit 1; }
done
for dest in "references/$step/$input" ${next:+"fixture/$next/$input"}; do
  [ -e "$dest" ] && { echo "$dest already exists; move it away first" >&2; exit 1; }
done
for dest in "references/$step/$input" ${next:+"fixture/$next/$input"}; do
  mkdir -p "$dest"
  rsync -a --exclude .git --exclude node_modules --exclude '.eval-*' --exclude AGENT_OUTPUT.log \
    --exclude input.txt --exclude output.txt --exclude meta.json --exclude trace.json \
    --exclude .claude --exclude '.specify/*' "$src/" "$dest/"
  mkdir -p "$dest/.specify/memory"
  cp "$src/.specify/feature.json" "$dest/.specify/"
  cp "$src/.specify/memory/constitution.md" "$dest/.specify/memory/"
  printf 'Adopted as it came from %s, step %s, candidate sonnet-5-5.\n' "$(basename "$run")" "$step" > "$dest/ADOPTED.md"
done
