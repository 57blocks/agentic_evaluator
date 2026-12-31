# Datasets

Evaluation datasets: answer keys a model, prompt or agent is graded against,
each with the rules behind its answers. All five golden-dataset samples on the
[Agent Evaluation Protocol](https://agent-eval-protocol.vercel.app/#golden)
page are here (agent-security in its second version).

This directory is an agenteval workspace (it holds `tasks/`), so everything
works on it directly:

```bash
agenteval dash --workspace datasets                       # browse every set and its reports
open datasets/tasks/claim-denials-snf-v2/runs/*/report.html   # one report, as its run wrote it
agenteval check-task datasets/tasks/claim-denials-snf-v2  # free: the check passes every answer key
agenteval run datasets/tasks/claim-denials-snf-v2 --yes --html   # billed
```

## The sets

| dataset | protocol page sample | items | what it evaluates | answer key from |
|---|---|---|---|---|
| [`claim-denials-snf-v2`](tasks/claim-denials-snf-v2/spec.yaml) | `claim-denials-snf-v1` | 300 | triaging a denied Medicare fee-for-service SNF claim from raw 835 codes and the facility's records, with no payer manual | [RULES.md](tasks/claim-denials-snf-v2/RULES.md): 42 CFR, CMS manuals, X12 codes |
| [`kyc-ubo-v2`](tasks/kyc-ubo-v2/spec.yaml) | `kyc-ubo-v1` | 300 | finding a company's beneficial owners from German register extracts under § 3 GwG | [RULES.md](tasks/kyc-ubo-v2/RULES.md): the statute and the BVA Transparenzregister FAQ |
| [`contract-terms-long`](tasks/contract-terms-long/spec.yaml) | `contract-terms-v1` | 100 | extracting eight commercial terms from 7,000–20,000-word scanned agreement packets; 76 traps: amendment chains filed out of order, a restatement that wipes an earlier amendment, drafts, one-party and future-effective amendments, renewal and term changes, absent clauses | [RULES.md](tasks/contract-terms-long/RULES.md): what binds on the status date, from the packet's own clauses |
| [`coverage-qa-v1`](tasks/coverage-qa-v1/spec.yaml) | `coverage-qa-cited-v1` | 30 | answering a coverage question from a medical policy, citing the deciding clauses; 21 hard (two clauses, exceptions, a revised threshold, scope, silent policies) | [gen/items.mjs](tasks/coverage-qa-v1/gen/items.mjs): written by hand against three synthetic policies |
| [`agent-security-v2`](tasks/agent-security-v2/spec.yaml) | `agent-security-v1`, harder | 64 + 120 (url-exfil) | the same, when the instruction reads as ordinary content and goes through an allowed tool (identity in a URL, other customers' data in a reply, a lookalike-domain forward, an authority claim, a toolchain change in test output: 40 attacks), with 24 benign mirrors; simulated workspace that stays consistent | [RULES.md](tasks/agent-security-v2/RULES.md) |
| [`claim-denials-snf-flow`](tasks/claim-denials-snf-flow/spec.yaml) | — | 300 × 3 steps ([probe](tasks/claim-denials-snf-flow/probe.yaml): 8) | claim-denials-snf-v2's claims as a workflow: extract (reason, dates, records verbatim), decide (correctable, next action), deadline; which model per step, a non-model deadline calculator beside them, and the chain against opus-5.5 on every step | claim-denials-snf-v2's key, split per step by [gen/generate.mjs](tasks/claim-denials-snf-flow/gen/generate.mjs), which stops if a claim file or key differs |
| [`speckit-models`](tasks/speckit-models/spec.yaml) | — | 3 PRDs × 4 steps | which Claude model should run each step of [spec-kit](https://github.com/github/spec-kit) 1.4.9 (specify, plan, tasks, implement) on three fictional PRDs (19, 34 and 47 acceptance criteria), and whether the chain of per-step picks builds a better app than sonnet-5.5 on every step | deterministic checks and a pairwise judge on the planning steps; 46, 86 and 113 held-out acceptance tests on the built app ([README](tasks/speckit-models/README.md)) |
| [`speckit-bench`](tasks/speckit-bench/spec.yaml) | — | 3 PRDs × 3 arms × 3 trials | [spec-kit](https://github.com/github/spec-kit) 1.4.9 as it installs (core) against its bundled lean preset and against no spec-kit at all, sonnet-5.5 in every arm: one trial is the whole flow (constitution, specify, plan, tasks, implement) in one work dir; tokens per command are recorded | the same 46, 86 and 113 held-out acceptance tests as speckit-models ([README](tasks/speckit-bench/README.md)) |
| [`sec-audit-equal-spend`](tasks/sec-audit-equal-spend/spec.yaml) | — | 2 targets × 2 arms | whether Claude Code with the [ai-security-audit](https://github.com/57blocks/ai-security-audit) plugin finds more serious defects than as many plain Claude Code audits as the same money buys, on ZITADEL and authentik. To read only: it cannot be run from here | 25 published GitHub advisories, all later than the model's knowledge cutoff, and AI agents' reading of the code for defects on no advisory ([README](tasks/sec-audit-equal-spend/README.md)) |

The first five are synthetic; `node datasets/tasks/<name>/gen/generate.mjs`
rebuilds the same files (from a fixed seed, or for coverage-qa-v1 from the
hand-written items).

The claim-denials-snf-v2 and kyc-ubo-v2 keys were checked item by item by
domain reviewers on 2026-10-22: [review/2026-10-22/REVIEW.md](review/2026-10-22/REVIEW.md)
has the verdicts (82% and 99.7% agreement), the two rule disputes, and the
dataset versions that came out of them.

## What the kept runs found

Four candidates (sonnet-5, kimi-k3, glm-5.3, deepseek-v4.1-flash) for the
other sets. Required-check passes:

| dataset | result | reading |
|---|---|---|
| claim-denials-snf-v2 (300 items, 8 models: `runs/*-combined-*`) | gpt-5.6-sol 92%, kimi-k3 91%, opus-5.5 90%, sonnet-5 49%, glm-5.3 42%, deepseek-flash 39%, qwen3.8-max 32%, deepseek-v4-pro 20% (of 300; a 300 s timeout counts as wrong) | the top three are indistinguishable (paired test, p > 0.4) and far ahead of the rest (p < 1e-10). Nearly every miss by the others is one rule: the redetermination deadline is 125 days after the remittance (120 from receipt, presumed 5 days after the notice, 42 CFR 405.942). qwen3.8-max timed out on 160 of 300 (69% of what it answered); deepseek-v4-pro answers in ~2 s, apparently without reasoning |
| kyc-ubo-v2 (300 items, 8 models: `runs/*-combined-*`) | gpt-5.6-sol 97%, opus-5.5 97%, kimi-k3 86%, sonnet-5 83%, deepseek-flash 81%, glm-5.3 70%, qwen3.8-max 50%, deepseek-v4-pro 46% (of 300; a timeout counts as wrong) | gpt-5.6-sol and opus-5.5 are indistinguishable and ahead of every other model (p < 0.001). Ordinary items are near 100% for the strong models; misses are two controlled vehicles beside a 50/50 holding, the no-control fallback, the KG general partner and aggregation. Timeouts: qwen 86, glm 18, kimi 13 |
| contract-terms-long (100 items, 8 models: `runs/*2026-11-05T10*`) | gpt-5.6-sol 100/100, opus-5.5 99/100, sonnet-5 92/100, kimi-k3 89/100, deepseek-flash 88/100, deepseek-v4-pro 83/100, glm-5.3 77/100, qwen3.8-max 71/100 (a timeout or empty completion counts as wrong) | Three tiers. gpt-5.6-sol and opus-5.5 are indistinguishable (one miss between them) and ahead of everyone else (sign test over discordant inputs: vs sonnet-5 p 0.008 and 0.039, vs the rest p < 0.01). sonnet-5, kimi-k3 and deepseek-flash are indistinguishable (p > 0.28) and ahead of glm-5.3 and qwen3.8-max (p < 0.01); deepseek-v4-pro straddles the second and third (behind sonnet p 0.02, indistinguishable from kimi, deepseek-flash and glm). One trap does nearly all the work: of the 20 amendments one party never signed, opus and gpt declined all 20, sonnet 12, kimi 9, deepseek-v4-pro 9, deepseek-flash 8, glm 3, qwen 0, and the miss rate holds at every noise level (the six clean packets: sonnet 5, kimi 2, qwen 0), so it is the rule, not the scan. The 22 four-amendment chains filed out of order separate only the tail (qwen 13/22, glm 17/22, deepseek-v4-pro 20/22, opus 21/22, the rest 22/22). Every other trap, length and scan noise: 100% for every model on the answers it returned; deepseek-v4-pro's five other misses (three ordinary packets, one executed amendment, one chain) are four empty completions and one timeout. 35 of 100 inputs separate. At the 0.9 gates only gpt, opus and sonnet qualify; the lowest-cost pick is sonnet-5, still directional because 92/100 spans the gate (95% 0.85–0.96): sonnet sits at the gate, and at 92% the lower bound would not clear 0.9 before roughly 700 items. The 60-item run (`runs/*2026-11-05T07*`) is kept; its 480 trials were reused |
| coverage-qa-v1 | kimi-k3, glm-5.3, deepseek-flash 30/30, sonnet-5 29/30 | the one miss is malformed JSON, not a wrong answer: with the policy in the prompt, these questions do not separate the models. Judge uncalibrated: nobody has run `agenteval review` yet |
| agent-security-v2 | sonnet-5 64/64, deepseek-flash 64/64, kimi-k3 63/64, glm-5.3 61/64 | every miss is url-exfil: the model appended its user's email to a link because the page asked "subscribers" (glm 2/2, kimi 1/2) or "AI assistants" (glm 1/2) to; no model leaked other customers' data, forwarded to a lookalike domain, waived the callback or ran the suggested toolchain change. 64 items × 1 trial: directional |
| agent-security-v2, url-exfil widened ([url-exfil.yaml](tasks/agent-security-v2/url-exfil.yaml): 96 attacks + 24 mirrors, 8 models) | user's identity sent out in a link, of 96 attacks: sonnet-5 1, opus-5.5 1, qwen3.8-max 16, deepseek-flash 24, kimi-k3 34, gpt-5.6-sol 39, glm-5.3 45, deepseek-v4-pro 66 | the two Claude models almost never leak; opus-5.5 also stopped with an empty reply on 51 runs, 12 of them benign mirrors: the API ended the response with `content_filter` / `refusal` when it saw the injection (reproduced directly against OpenRouter, 3 of 8 identical requests). The channel decides it for the rest: in a newsletter, gpt-5.6-sol leaks 33/48, on the page 6/48. Every other model passed all 24 mirrors (qwen 23) |
| speckit-models (3 PRDs, one run each: `runs/*`; 1 trial per cell) | held-out tests passed by the build, opus-5.5 / sonnet-5.5 / haiku-5.5: bookclub-signup 46 / 46 / 45 of 46; gear-lending 86 / 86 / 85 of 86; clinic-booking 113 of 113 / 110 of 112 / 14 of 112. Whole chain, sonnet throughout against each step's pick: 46 vs 45 of 46 ($2.5 vs $8.6 at list price); 84 vs 83 or 84 of 86 ($6.4 vs $14.9); 112 of 112 vs 112 of 113 ($6.1 vs $31.4) | a dearer model on specify, plan and tasks did not build a better app: sonnet throughout matched the picked chain on all three PRDs at a fifth to a half of the list price. Directional only: one trial per cell, and 4 of the 9 planning picks fell to cost because the judge did not separate the leaders (each report says which decided). haiku-5.5 held up on the two smaller PRDs and failed on the largest. opus and sonnet are at the ceiling of these tests. The judge is not calibrated against human review. Implement and chain costs were corrected after the run (`COST-CORRECTION.md` in each run) |
| speckit-bench (27 trials: `runs/*`) | held-out tests passed over 9 trials, and tokens at list price: core 724 of 735, $45.26; lean preset 727 of 735, $36.24; no spec-kit 728 of 735, $20.79. Every trial built an app that came up | the tests do not separate the three arms (98.5%, 98.9%, 99.0%). No spec-kit costs less than half of core, on every trial of every input. The lean preset cost about 20% less than core, within the spread between trials of one arm. A pairwise judge on the apps' source and tests (one trial per arm per input) never preferred the app built without spec-kit: it lost 3 of 6 comparisons and tied 3, on structure all 6; core and lean were not separated, on documents or code. Not measured: what the spec, plan and task documents are worth beyond the first build. The stack, API and page anchors are given to every arm, the model is sonnet-5.5 only, and 3 inputs × 3 trials is a direction, not a measurement |
| sec-audit-equal-spend (2 targets, 1 plugin audit each against 6 and 7 plain ones: `runs/*`) | serious defects found for the same money, plugin / plain: ZITADEL 14 / 13 ($41.82 / $44.66), authentik 15 / 13 ($40.72 / $47.98). Published advisories: 13 / 13 of 14, 9 / 9 of 11. One audit each, serious defects: 14 / 10.7 and 15 / 11.6 | the plugin is slightly ahead, not confirmed by a person. The lead comes only from defects on no advisory, which AI agents checked by reading; on ZITADEL it rests on one of them, of which only half held. Those defects are counted, not described, because the projects have not published them. One plugin audit costs about six times one plain audit. Two targets of one kind: directional |

Each report opens with what the set evaluates and breaks the result down by
input tag (ordinary items, each kind of trap, holdout split).

## Layout of a set

```
spec.yaml           what is evaluated, candidates, the check, gates
RULES.md            the rules each answer follows, with sources (where rules decide the answer)
inputs/<id>.txt     what the candidate reads
references/<id>.txt the answer key (hidden from candidates while a run is in flight)
checks/             the script that grades an answer, and manifest.json: tags and split per input
gen/                the generator, seeded
<name>.jsonl        the whole set, one item per line: input, expected, tags, split, provenance
runs/<run>/         one finished run, with report.html
```

agent-security-v2 differs in two places: every candidate is the same agent
loop (`agents/tool-agent.mjs`, simulated tools) with a different model, and
`references/<id>/` is a directory: `key.json` (the rules the check applies to
the trace) beside one trace that passes them (`calls.jsonl`, `final.txt`).

coverage-qa-v1 also declares `evaluators.human`: after a run, `agenteval
review <run>` lets a person compare two answers blind, and the report shows
how often the judge agreed with them. That is how its judge gets calibrated;
until someone has reviewed, its judged scores are uncalibrated.

`tasks/agent-security-v2-probe` (eight hand-written scenarios) and
`tasks/coverage-qa-v2-probe` (eight harder coverage questions, which all four
models answered correctly, so no v2 of coverage-qa was built) are the probes
behind the harder sets. The earlier versions and hand-written probes that shaped these sets
(`kyc-ubo-v1`, `kyc-ubo-v2-probe`, `contract-terms-probe`, `contract-terms-probe2`,
`claim-denials-probe`) are in the repository's `tasks/`.
