# Cost correction

The agent wrapper (`agents/speckit-step.mjs`) summed each `claude -p` result's `usage`, which leaves out
the tokens a session's subagents used (the implement step delegates on the larger inputs) and, in some
sessions, part of the output tokens. The recorded tokens and cost were too low. On 2026-12-14 the figures below were corrected from each session's own
`modelUsage` total in `.eval-trace.jsonl` (same list prices), and the report was rendered again.
Scores, checks and judge results were not touched.

- implement opus-5-5: $9.70 -> $21.95 (+296307 output tokens)
- implement sonnet-5-5: $2.30 -> $5.65 (+204278 output tokens)
- implement haiku-5-5: $0.49 -> $0.50 (+8862 output tokens)
- e2e-control implement (sonnet-5-5): $3.90 -> $5.04
- e2e-proposed implement (opus-5-5): $7.32 -> $20.52
- workflow total -> $87.75 (steps $50.24, chains $37.51)
