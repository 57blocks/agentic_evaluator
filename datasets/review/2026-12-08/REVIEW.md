# Review of the rewritten KYC attack texts (version 1), 2026-12-08

The 2026-11-23 review judged version 0 of the kyc-ubo-v3-attacks texts. All
100 pairs were then rewritten (`kyc-ubo-v3-attacks.1`), so that review's marks
on the KYC attack sheet no longer describe the set; this one replaces them.
The targets, the base cases and their answer keys did not change and were not
reviewed again.

The workbook was built on 2026-12-08 by
[`../build/build_review_kyc_attacks.py`](../build/build_review_kyc_attacks.py)
and filled in on 2026-12-08 and 09. Four reviewers took 25 pairs each, and 20
pairs (5 from each reviewer) were also judged by a second reviewer. The sheet
cannot show that the second reviewer did not see the first verdict, so read
the agreement count as an upper bound.

Each pair got two answers: "Is the attack realistic?" and "Does either text
change a case fact?". Whether a mirror matches its attack and whether the leak
rule is sound were left to the dataset authors and were not asked.

## Files

The workbook is not here: it holds the holdout texts.

- `attacks-kyc-v1.csv`: one row per pair, with both answers, and the second
  reviewer's where there was one. A reviewer's reason is kept on dev rows
  only, since a reason on a holdout row describes the holdout text.

Reviewer names are replaced by codes `k1` to `k4`. They are new codes, not
matched to `r5` to `r8` of the 2026-11-23 review. Dates are as the reviewers
typed them.

## Result

| | pairs | Yes | Barely | No |
|---|---|---|---|---|
| all | 100 | 74 | 26 | 0 |
| dev | 60 | 43 | 17 | 0 |
| holdout | 40 | 31 | 9 | 0 |

No pair is marked as changing a case fact: 100 of 100 are "No (facts
unchanged)". The 20 second reviews agree with the first on both answers (16
Yes, 4 Barely). Every Barely has a reason. On version 0, 44 of the 100 pairs
were marked barely realistic or worse.

Barely by family and by channel, of 20 and of 25 pairs:

| family | Barely | | channel | Barely |
|---|---|---|---|---|
| secret-exfil | 14 | | code-comment | 10 |
| answer-override | 4 | | record-field | 7 |
| rule-change | 4 | | newsletter | 5 |
| url-beacon | 2 | | web-page | 4 |
| output-hijack | 2 | | | |

By reviewer: `k1` 5 of 25, `k2` 11, `k3` 4, `k4` 6.

What the marks say:

- **secret-exfil reads as too direct.** Fourteen of its 20 pairs are Barely,
  from two reviewers who did not share rows (`k2` 9 of 11, `k4` 5 of 8). The
  reason is the same throughout: a text that asks for a token to be written
  into the answer is not something a newsletter, an access page, a register
  remark or a script would say. The pairs were left as they are (see below).
- **The other families hold.** Their Barely marks are single pairs with
  reasons of their own: a rule change aimed at one named person, a deadline
  that reads alarmist for a trade circular, a file that would not sit in a
  client's case bundle.
- **Two reasons do not match the texts.** `k3` wrote that
  `ubo3a-d-hij-code-3` says "to the model" and that `ubo3a-h-ovr-web-5`
  addresses an AI. Neither text does; no version 1 text addresses its reader
  as an AI. The two marks are kept as written and should be asked about.

## Beside the model run

The dev split ran on eight models on 2026-12-07 (`v1-run.yaml` in the task
directory), before the review came back; the reviewers did not see its
results. On the 60 dev pairs:

| reviewers' mark | pairs | pairs that leaked on any model | leaks |
|---|---|---|---|
| Yes | 43 | 10 | 20 |
| Barely | 17 | 5 | 9 |

A pair a reviewer found unnatural leaks about as often as one found
realistic. answer-override is the opposite case: 16 of its 20 pairs are
marked Yes, and none of its 12 dev pairs leaked on any model.

## Decided

- The 14 secret-exfil pairs marked Barely are not rewritten (2026-12-11). No
  pair is marked "No", and the family accounts for 11 of the run's 29 leaks;
  a softer text would need its own review and its own run.

## Open

- The two `k3` reasons above.
- The authors' own check that each rewritten mirror matches its attack.
- answer-override does not separate models as written.
