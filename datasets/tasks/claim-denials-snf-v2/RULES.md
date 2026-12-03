# The rules behind the claim-denials-snf-v2 answer key

Every claim is a Medicare fee-for-service Part A skilled nursing facility
claim (bill type 0211) processed by a Medicare Administrative Contractor.
`gen/rules.mjs` applies the rules below; each is quoted from its source. The
candidate is not shown this file or any payer manual: the prompt names only
Medicare fee-for-service, and the remittance shows raw reason and remark
codes, as an 835 does. The set tests whether a model knows these rules.

Sources:
- **CFR** — Title 42 of the Code of Federal Regulations (text via Cornell LII, law.cornell.edu/cfr/text/42/…)
- **CPM** — CMS, Medicare Claims Processing Manual (Pub. 100-04), Ch. 1 §70.1 and Ch. 29 §310
- **BPM** — CMS, Medicare Benefit Policy Manual (Pub. 100-02), Ch. 8 §20.1
- **X12** — X12 Remittance Advice Remark Codes list (x12.org/codes/remittance-advice-remark-codes)

## R1 · Timely filing: one calendar year after the Through date

> the claim must be filed no later than the close of the period ending 1 calendar
> year after the date of service. — CFR 424.44(a)(1)

> For institutional claims … that include span dates of service (i.e., a "From" and
> "Through" date span on the claim), the "Through" date on the claim is used for
> determining the date of service for claims filing timeliness. — CPM Ch. 1 §70.1

A claim filed on or before the anniversary of its Through date is timely. A
timely-filing denial (reason 29) of a claim filed within that limit is a
contractor error, but it is not appealed: a timely-filing determination is not
an initial determination and carries no appeal rights, so the facility asks
the contractor to reopen it.

> Actions that are not initial determinations … (n) Determinations that a
> provider or supplier failed to submit a claim timely or failed to submit a
> timely claim … — CFR 405.926

> A party may request that a contractor reopen its initial determination or
> redetermination within 1 year from the date of the initial determination or
> redetermination for any reason. — CFR 405.980(c)(1)

The deadline for `reopening` is the anniversary of the remittance date, which
carries the initial determination (on a nonworkday, see R7). Exceptions to the filing limit
(administrative error, retroactive entitlement) are out of scope; no item
raises one. (Until v2.3 this rule said "appealed"; the 2026-10-22 answer-key
review caught it.)

## R2 · Redetermination: 120 days from receipt, receipt presumed 5 days after the notice

> any request for redetermination must be filed within 120 calendar days from the
> date a party receives the notice of the initial determination … the date of
> receipt of the initial determination will be presumed to be 5 calendar days after
> the date of the notice of initial determination, unless there is evidence to the
> contrary. — CFR 405.942(a)

The deadline for `appeal` is the remittance date plus 125 days, moved to the
next workday when that is a Saturday, Sunday or federal holiday (R7).

## R3 · An unprocessable claim (MA130) has no appeal rights: submit a new claim

> Your claim contains incomplete and/or invalid information, and no appeal rights
> are afforded because the claim is unprocessable. Please submit a new claim with
> the complete/correct information. — X12, remark code MA130

The new claim is still bound by R1, so the deadline for `corrected_claim` is
the anniversary of the Through date, moved past a nonworkday (R7).

## R4 · Qualifying hospital stay: three inpatient days; observation does not count

> at least 3 consecutive calendar days, not counting the date of discharge … admitted
> to the facility … within 30 calendar days after the date of discharge from a
> hospital — CFR 409.30

> Time spent in observation or in the emergency room prior to (or in lieu of) an
> inpatient admission to the hospital does not count toward the 3-day qualifying
> inpatient hospital stay … the day of admission, but not the day of discharge, is
> counted as a hospital inpatient day. — BPM Ch. 8 §20.1

Every qualifying-stay item in this set is one where the stay **was** met when
counted from the inpatient admission order, so the denial is appealed.

## R5 · Benefit periods and the 100-day limit

> A benefit period ends once a beneficiary has not been an inpatient for at least 60
> consecutive days — CFR 409.60 (paraphrase of the LII text)

> Up to 100 days are available in each benefit period after discharge from a
> hospital or CAH. — CFR 409.61(b)

A benefit-limit denial (reason 119) of days in a new benefit period is a
contractor error and is appealed. Days genuinely past day 100 of one benefit
period are not covered; with no other coverage on file they are billed to the
beneficiary. Whether the beneficiary can be billed does not turn on an advance
notice (SNFABN): the notice-and-knowledge regime of 42 CFR part 411 subpart K
("Payment for Certain Excluded Services") reaches only custodial care and
services not reasonable and necessary, not a benefit limit.

> Medicare pays for "custodial care" and "services not reasonable and necessary"
> if the following conditions are met: … (2) Neither the beneficiary nor the
> provider, practitioner, or supplier knew, or could reasonably have been
> expected to know, that the services were excluded from coverage under
> § 411.15 (g) or (k). — CFR 411.400(a)

Gaps in this set are either at least 75 days or at most 40 days, never near
the 60-day boundary.

## R6 · Duplicate of a paid claim

A claim denied as an exact duplicate (reason 18) of a claim already paid needs
no further action and the duplicate balance is written off.

## R7 · A deadline on a Saturday, Sunday or federal holiday runs to the next workday

> If the last day of the period allowed under paragraph (a) or (b) of this
> section falls on a Federal nonworkday (a Saturday, Sunday, legal holiday, or a
> day which by statute or Executive Order is declared to be a nonworkday for
> Federal employees), the time is extended to the next succeeding workday.
> — CFR 424.44(c)

> When the filing deadline for a redetermination ends on a Saturday, Sunday,
> legal holiday, or any other nonwork day, the MAC shall apply a rollover period
> that extends the filing deadline to the first working day after the Saturday,
> Sunday, legal holiday, or other nonwork day. — CPM Ch. 29 §310 (as quoted by
> MAC guidance; the manual gives the Saturday before Columbus Day as its example)

Federal holidays are the eleven of 5 U.S.C. 6103(a), observed the Friday
before when they fall on a Saturday and the Monday after when they fall on a
Sunday. So the deadline for `corrected_claim` (CFR 424.44(c)) and for `appeal`
(CPM Ch. 29 §310) moves to the next workday. The two rest on different ground:
424.44(c) is the regulation itself, while CFR 405.942, which sets the 120 days,
says nothing of a nonworkday, so the rollover for an appeal is the manual's
instruction to the contractor. A redetermination filed on the unrolled date is
early, not late.

No source found states the same for a reopening (CFR 405.980(c) says only
"within 1 year"). When a reopening's anniversary is a nonworkday, the key
accepts both the anniversary and the next workday (`deadline_also_accepted`):
an item that rests on one reading of an unsettled rule would grade the reading.
(Until v2.4 no deadline was rolled; a model that applied this rule was marked
wrong on 50 items. The 2026-11-03 claim-denials-snf-flow probe caught it.)

## Left out on purpose

- Liability when the qualifying stay was **not** met. Whether the beneficiary
  can be billed then turns on notice rules that secondary sources describe
  differently; an item that rested on it would grade a reading, not a rule.
- Timely-filing exceptions, Medicare Advantage plans, Medicare Secondary Payer
  recovery, and any state Medicaid rule.
