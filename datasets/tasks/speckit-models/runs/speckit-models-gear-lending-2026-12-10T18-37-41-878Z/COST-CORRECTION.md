# Cost correction

The agent wrapper (`agents/speckit-step.mjs`) summed each `claude -p` result's `usage`, which leaves out
the tokens a session's subagents used (the implement step delegates on the larger inputs) and, in some
sessions, part of the output tokens. The recorded tokens and cost were too low. On 2026-12-14 the figures below were corrected from each session's own
`modelUsage` total in `.eval-trace.jsonl` (same list prices), and the report was rendered again.
Scores, checks and judge results were not touched.

- implement opus-5-5: $13.01 -> $20.39 (+176136 output tokens)
- implement sonnet-5-5: $2.71 -> $3.74 (+64146 output tokens)
- implement haiku-5-5: $0.42 -> $0.62 (+175531 output tokens)
- e2e-control implement (sonnet-5-5): $1.08 -> $5.30
- e2e-proposed implement (sonnet-5-5): $0.45 -> $9.84
- workflow total -> $67.19 (steps $45.95, chains $21.24)
