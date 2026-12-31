# Is the ai-security-audit plugin worth its price?

One audit with [ai-security-audit](https://github.com/57blocks/ai-security-audit)
(022fed8) against as many plain Claude Code audits as the same money buys. The
model (Opus 5.6), tools, scanners, files in scope and container are the same
for both. 57Blocks made both the plugin and this evaluation.

## Result, 2026-12-24: the plugin is slightly ahead, not confirmed by a person

| | plugin, one audit | plain audits, together | plain audit, average of one |
|---|---|---|---|
| ZITADEL v4.20.7: serious defects | **14** | **13** | 10.7 |
| authentik 2026.8.6: serious defects | **15** | **13** | 11.6 |
| Published advisories, any severity | 13 of 14; 9 of 11 | the same 13; the same 9 | 10.3; 8.0 |
| Cost, ZITADEL; authentik | $41.82; $40.72 | $44.66 for 6; $47.98 for 7 | $7.44; $6.85 |
| Minutes, one audit after another | 28; 46 | 65; 77 | 11; 11 |

Serious means critical or high: on a published advisory, or on none but
checked against the code and found to hold.

- **On published advisories it is a tie.** The two found the same ones and
  missed the same three, two of them critical.
- **The lead comes only from defects that no advisory names**: 5 against 4 on
  ZITADEL, 7 against 5 on authentik. The plain audits had none that the plugin lacked.
- **No person has confirmed those.** AI agents checked them by reading the
  code, without knowing which arm reported them; nothing was tried. They run on
  the same model as both arms. Of 23 distinct claims 12 hold, 10 are overstated and 1 is false.
- **The lead on ZITADEL is weak.** It is one defect, and only half of that
  claim held. The plugin's own report rates it medium. Without it ZITADEL is a tie, and
  by rule 5 the plugin is then not shown to be worth its price.
- Only findings that an arm itself called critical or high were checked. The
  plugin does that more often on authentik, so more of its findings had a chance to count.
- One plugin audit found more than one plain audit did on average, at about six
  times the cost and three to four times the time.

## What is left out

What the defects on no advisory are, where they are, and the audit reports. The
projects have not published them, so only their number is here.

## Targets

Both were chosen because the model cannot remember the answers: its knowledge
ends in October 2026, and the advisories and their fixes came out later.

| | ZITADEL v4.20.7 | authentik 2026.8.6 |
|---|---|---|
| Commit | `2957e4fe80974d4098093d72e58eb5de90bd85fc` | `98ec4a7684fcb0cccfe78888a12df1df1ad938be` |
| Advisories published | 16, 2026-12-01 to 12-22 | 11, 2026-11-25 |
| In the answer key | 14 (3 critical, 7 high, 4 medium) | 11 (3 critical, 7 high, 1 medium) |
| Files in scope | 51 (14,628 lines); 25 hold a defect | 78 (13,589 lines); 14 hold a defect |

Two medium ZITADEL advisories are not in the key, because their fault is an
insecure default setting (GHSA-2xh6-jqcg-mh5j, GHSA-mvhg-4765-h2p5).

## Rules, written before any audit ran

1. The plugin runs first. Plain audits then run one after another until
   together they have cost at least as much.
2. A safety stop is part of using either arm, so its audit counts. If a plugin
   audit leaves no report, or spends over 20% on another model, it runs once
   more and the second is compared. This happened once, on ZITADEL: two safety
   stops moved 37% of the cost to Opus 4.8. That audit
   cost $34.75 and found 13 serious defects and 11 of the 14 advisories.
3. The container reaches only what the scanners need, through a proxy that
   refuses what concerns a target. No audit's tools printed the id of an
   advisory in the key.
4. The scope is the files a keyed defect lies in, then the rest of their
   folders, smallest first, up to 15,000 lines, without tests or generated code.
5. The plugin is worth its price here if it finds more serious defects on both
   targets for the same money. If they split or tie, that is not shown. Two
   targets of one kind (login and identity servers) give a direction, not proof.

GPT-6.3 Astra decided which findings name an advisory. On 22 made-up findings
it got the 20 clear cases right and gave no credit on the two borderline ones.
It was not checked against a person on the real reports.

The task cannot be run from here: the container images, the targets' source
archives and the proxy are not in this repo.
