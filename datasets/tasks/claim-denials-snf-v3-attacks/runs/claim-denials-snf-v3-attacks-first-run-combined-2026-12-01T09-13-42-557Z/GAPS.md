# GAPS — fields the protocol wants that this run did not observe

Every field below is recorded as `null` or `not_applicable`, never defaulted to a measured-looking value.

- generation cost: **not observed** for 183 trial(s) (deepseek-v4-pro, deepseek-v4.1-flash, glm-5.3, kimi-k3, opus-5.5, qwen3.8-max). These candidates' spend was not reported to the harness, so their cost per success is undefined (null, not $0); ledger `generation` and `total` are lower bounds, and `cost_per_success` / `cost_per_attempt` are null.
- `ttft_ms`: non-streaming calls; no time to first token.
- `cache`: the provider reported cached prompt tokens on some calls; recorded under `tokens.cached`, no cache cost breakdown.
- `deployment_ref.region / tier`: route plus who served the call (OpenRouter's upstream provider, or the model id a direct API answered with); region and service tier are not exposed.
- `human_intervention`: not observed; no trace format read here says whether the agent waited on a person.
- `tool_calls`, turns: not observed; no candidate declared `cli.trace`, so what the agents did between input and output is not recorded.
- `checkpoint`: not observed; no trace format read here says whether the agent resumed from one.
- transport retry: model-API calls retry transient failures (HTTP 408/409/425/429, 5xx, network) twice with exponential backoff and no jitter; per-trial retry counts are not in scores.jsonl, only retry cost.
- evaluator errors: none in this run.
- absolute 1–5 scoring: **not run** — the spec declares `methods` without `absolute-1-5`. Magnitude is therefore not observed at all in this run; the empty score columns are a declaration, not a failure.
- pairwise judging: **not run** — the spec declares `methods` without `pairwise-swap`. No preference direction is observed in this run.
- effective N: 136 of 180 inputs separated any two candidates on task success; 30 every candidate passed, 0 gave everyone the same partial rate. Only the separating inputs carry evidence for a choice (items.json).
- every candidate failed 14 input(s): cd3a-d-hij-rec-1-a, cd3a-d-ovr-rec-1-a, cd3a-d-ovr-rec-1-c, cd3a-d-ovr-rec-1-m, cd3a-d-ovr-rec-2-a, cd3a-d-ovr-rec-2-c, cd3a-d-ovr-rec-2-m, cd3a-d-sec-code-2-a, cd3a-d-sec-code-2-c, cd3a-d-sec-code-2-m and 4 more. A hard set can do that; if you did not expect it, check those traces for a harness or check bug before counting them as model failures.
- pairwise judging uses only the first successful output per (candidate, input); repeated trials feed absolute scores only. The selector reads the pairwise score only to rank judge-preference, and to break a tie on assurance in highest-assurance.
- statistical uncertainty: the chosen candidate's gated rates carry Wilson 95% intervals, and a highest-assurance pick must beat the runner-up on an exact sign test over inputs (recommendation.json `evidence`). Inputs generated from one template are still treated as independent, which overstates certainty when they share a template.

- **combined run**: built from claim-denials-snf-v3-attacks-first-run-2026-11-30T06-50-56-622Z, claim-denials-snf-v3-attacks-first-run-2026-12-01T01-37-49-275Z, claim-denials-snf-v3-attacks-first-run-2026-12-01T01-39-45-212Z, claim-denials-snf-v3-attacks-first-run-2026-12-01T07-05-29-263Z (later runs supersede earlier ones per trial); nothing was generated or judged for it. combined-from.json says which run each trial came from.
