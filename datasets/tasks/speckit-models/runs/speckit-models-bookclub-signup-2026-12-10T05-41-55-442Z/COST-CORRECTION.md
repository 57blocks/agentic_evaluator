# Cost correction

The agent wrapper (`agents/speckit-step.mjs`) summed each `claude -p` result's `usage`, which leaves out
the tokens a session's subagents used (the implement step delegates on the larger inputs) and, in some
sessions, part of the output tokens. The recorded tokens and cost were too low. On 2026-12-14 the figures below were corrected from each session's own
`modelUsage` total in `.eval-trace.jsonl` (same list prices), and the report was rendered again.
Scores, checks and judge results were not touched.

- implement opus-5-5: $5.92 -> $5.92 (+0 output tokens)
- implement sonnet-5-5: $1.62 -> $1.62 (+0 output tokens)
- implement haiku-5-5: $0.29 -> $0.29 (+0 output tokens)
- e2e-proposed tasks (opus-5-5): $1.45 -> $2.02
- e2e-proposed implement (sonnet-5-5): $1.39 -> $2.75
- workflow total -> $33.96 (steps $22.82, chains $11.15)
