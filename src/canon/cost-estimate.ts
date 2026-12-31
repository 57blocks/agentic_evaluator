/**
 * What a run is likely to cost, from what earlier runs of the task cost.
 *
 * A candidate's trials on a step are priced at the mean of its earlier trials
 * there, input by input where it has been on that input; a judge's verdicts at
 * the mean of its earlier ones on that step. A model that was never on a step
 * is priced on the other candidates' tokens there, which is only a rough
 * figure: how much a model writes is most of its cost, and differs several
 * times over between models. What nothing on record can price is named, never
 * counted as $0.
 *
 * The ranges come from replaying our own recorded runs, each predicted from
 * the ones before it (2026-12-30, 137 of them): what was paid fell inside the
 * range for 92% of those with `ENOUGH` earlier trials of every candidate, and
 * for 88% of the others. Pure: `core/cost-history.ts` reads the records.
 */

/** One earlier trial. `usd` is null when what it spent was not observed. */
export interface PastTrial {
  step: string;
  candidate: string;
  model: string;
  input: string;
  usd: number | null;
  tokens: { prompt: number; completion: number };
}

export interface CostHistory {
  /** Runs that held anything to go by. */
  runs: number;
  trials: readonly PastTrial[];
  /** The same, for the steps of end-to-end arms: they start from real handoffs, so they are priced apart. */
  armTrials: readonly Omit<PastTrial, "tokens">[];
  verdicts: ReadonlyArray<{ step: string; kind: JudgingKind; judge: string; usd: number }>;
  /** Per case: the judge on two arms' deliveries. */
  deliveries: ReadonlyArray<{ judge: string; usd: number }>;
}

export type JudgingKind = "pairwise" | "absolute";

export interface EstimatedCandidate {
  id: string;
  model: string;
  /** False for a command that does not say what it spends. */
  reportsSpend: boolean;
  /** USD per million tokens, for a model that can be priced without having run. */
  price?: { input: number; output: number };
}

/** A step as the estimate needs it. */
export interface EstimatedStep {
  step: string;
  candidates: readonly EstimatedCandidate[];
  inputs: readonly string[];
  trials: number;
  judging: ReadonlyArray<{ kind: JudgingKind; judge: string; verdicts: number }>;
}

export interface EstimatedChain {
  steps: readonly EstimatedStep[];
  control: string | null;
  /** The judge on the arms' deliveries, when declared. */
  judged: { judge: string; cases: number } | null;
}

export interface CostBand {
  usd: number;
  low: number;
  high: number;
}

export interface CostEstimate extends CostBand {
  steps: Array<CostBand & { step: string }>;
  e2e: CostBand | null;
  /** Earlier runs and trials it was worked out from. */
  basis: { runs: number; trials: number };
  /** Priced on the other candidates' tokens: never ran on that step. */
  borrowed: string[];
  /** Priced on fewer than `ENOUGH` earlier trials. */
  thin: string[];
  /** In the plan, and not in the figure. */
  unknown: string[];
}

/** Earlier trials from which the narrower range holds. */
const ENOUGH = 5;
const RANGE = {
  known: { low: 0.7, high: 1.5 },
  thin: { low: 0.5, high: 3 },
  borrowed: { low: 0.25, high: 6 },
} as const;

type Basis = keyof typeof RANGE;
type Priced = { band: CostBand; basis: Basis };
type Unpriced = { why: string };

const ZERO: CostBand = { usd: 0, low: 0, high: 0 };
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const add = (a: CostBand, b: CostBand): CostBand => ({ usd: a.usd + b.usd, low: a.low + b.low, high: a.high + b.high });
const total = (bands: readonly CostBand[]): CostBand => bands.reduce(add, ZERO);
const bandOf = (usd: number, basis: Basis): CostBand => ({ usd, low: usd * RANGE[basis].low, high: usd * RANGE[basis].high });
const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

function groupBy<T>(xs: readonly T[], keyOf: (x: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const x of xs) {
    const group = groups.get(keyOf(x));
    if (group) group.push(x);
    else groups.set(keyOf(x), [x]);
  }
  return groups;
}

type Seen = Pick<PastTrial, "input" | "usd">;

/** `trials` runs on each input, at what the candidate's earlier trials cost. Null when none of them was observed. */
function fromOwn(seen: readonly Seen[], inputs: readonly string[], trials: number): Priced | null {
  const observed = seen.filter((t): t is Seen & { usd: number } => t.usd !== null);
  if (observed.length === 0) return null;
  const byInput = groupBy(observed, (t) => t.input);
  const overall = mean(observed.map((t) => t.usd));
  const usd = inputs.reduce((sum, i) => sum + trials * (byInput.has(i) ? mean(byInput.get(i)!.map((t) => t.usd)) : overall), 0);
  return { band: bandOf(usd, observed.length < ENOUGH ? "thin" : "known"), basis: observed.length < ENOUGH ? "thin" : "known" };
}

/** The other candidates' typical tokens on the step, at this one's price. */
function fromOthers(c: EstimatedCandidate, onStep: readonly PastTrial[], runs: number): Priced | null {
  if (!c.price) return null;
  const spoke = onStep.filter((t) => t.candidate !== c.id && t.tokens.completion > 0);
  const each = [...groupBy(spoke, (t) => t.candidate).values()];
  if (each.length === 0) return null;
  const typical = (pick: (t: PastTrial) => number): number => median(each.map((ts) => mean(ts.map(pick))));
  const perTrial = (typical((t) => t.tokens.prompt) * c.price.input + typical((t) => t.tokens.completion) * c.price.output) / 1_000_000;
  return { band: bandOf(perTrial * runs, "borrowed"), basis: "borrowed" };
}

const isOf = (c: EstimatedCandidate, step: string) => (t: Pick<PastTrial, "step" | "candidate" | "model">): boolean =>
  t.step === step && t.candidate === c.id && t.model === c.model;

function priceCandidate(c: EstimatedCandidate, s: EstimatedStep, h: CostHistory, inArm: boolean): Priced | Unpriced {
  const own = h.trials.filter(isOf(c, s.step));
  const arms = inArm ? h.armTrials.filter(isOf(c, s.step)) : [];
  const priced = fromOwn(arms, s.inputs, s.trials) ?? fromOwn(own, s.inputs, s.trials);
  if (priced) return priced;
  if (!c.reportsSpend) return { why: "its command does not report what it spends" };
  if (own.length > 0) return { why: "what its earlier trials spent was not observed" };
  return fromOthers(c, h.trials.filter((t) => t.step === s.step), s.inputs.length * s.trials) ?? { why: "it has not run on this step before" };
}

type Notes = Pick<CostEstimate, "borrowed" | "thin" | "unknown">;

function estimateStep(s: EstimatedStep, h: CostHistory): { band: CostBand; notes: Notes } {
  const notes: Notes = { borrowed: [], thin: [], unknown: [] };
  const bands: CostBand[] = [];
  for (const c of s.candidates) {
    const p = priceCandidate(c, s, h, false);
    if ("why" in p) notes.unknown.push(`${c.id} on ${s.step} (${p.why})`);
    else {
      bands.push(p.band);
      if (p.basis !== "known" && p.band.usd > 0) notes[p.basis].push(`${c.id} on ${s.step}`);
    }
  }
  for (const j of s.judging) {
    if (j.verdicts === 0) continue;
    const asked = h.verdicts.filter((v) => v.step === s.step && v.kind === j.kind && v.judge === j.judge).map((v) => v.usd);
    if (asked.length === 0) notes.unknown.push(`the judge ${j.judge} on ${s.step} (${j.verdicts} ${j.kind} verdicts; it has not judged this step before)`);
    else bands.push(bandOf(mean(asked) * j.verdicts, asked.length < ENOUGH ? "thin" : "known"));
  }
  return { band: total(bands), notes };
}

/**
 * Both arms, run to the end. The control is known; the other arm is the steps'
 * picks, which are not, so it ranges from not run at all (the picks are the
 * control) to the dearest candidate on every step.
 */
function estimateChain(chain: EstimatedChain, h: CostHistory): { band: CostBand; unknown: string[] } {
  const unknown: string[] = [];
  const bands: CostBand[] = [];
  for (const s of chain.steps) {
    const priced = s.candidates.map((c) => ({ c, p: priceCandidate(c, s, h, true) }));
    const known = priced.flatMap(({ c, p }) => ("why" in p ? [] : [{ id: c.id, band: p.band }]));
    const control = known.find((k) => k.id === chain.control);
    if (control) bands.push(control.band);
    else unknown.push(`the end-to-end control ${chain.control ?? "(none)"} on ${s.step}`);
    if (known.length > 0) bands.push({ usd: mean(known.map((k) => k.band.usd)), low: 0, high: Math.max(...known.map((k) => k.band.high)) });
    else unknown.push(`the end-to-end combination on ${s.step}`);
  }
  if (chain.judged) {
    const asked = h.deliveries.filter((d) => d.judge === chain.judged!.judge).map((d) => d.usd);
    if (asked.length === 0) unknown.push(`the judge ${chain.judged.judge} on the arms' deliveries (${chain.judged.cases} cases)`);
    else bands.push({ ...bandOf(mean(asked) * chain.judged.cases, asked.length < ENOUGH ? "thin" : "known"), low: 0 });
  }
  return { band: total(bands), unknown };
}

export function estimateCost(steps: readonly EstimatedStep[], chain: EstimatedChain | null, history: CostHistory): CostEstimate {
  const each = steps.map((s) => ({ step: s.step, ...estimateStep(s, history) }));
  const e2e = chain ? estimateChain(chain, history) : null;
  const planned = new Set(steps.flatMap((s) => s.candidates.map((c) => `${s.step}\0${c.id}\0${c.model}`)));
  return {
    ...total([...each.map((e) => e.band), ...(e2e ? [e2e.band] : [])]),
    steps: each.map(({ step, band }) => ({ step, ...band })),
    e2e: e2e?.band ?? null,
    basis: { runs: history.runs, trials: history.trials.filter((t) => t.usd !== null && planned.has(`${t.step}\0${t.candidate}\0${t.model}`)).length },
    borrowed: each.flatMap((e) => e.notes.borrowed),
    thin: each.flatMap((e) => e.notes.thin),
    unknown: [...each.flatMap((e) => e.notes.unknown), ...(e2e?.unknown ?? [])],
  };
}

const plain = (n: number): string => (n === 0 ? "$0" : n >= 10 ? `$${n.toFixed(0)}` : n >= 0.1 ? `$${n.toFixed(2)}` : `$${n.toPrecision(2)}`);
const listed = (xs: readonly string[], most = 3): string => (xs.length > most + 1 ? `${xs.slice(0, most).join(", ")} and ${xs.length - most} more` : xs.join(", "));

/**
 * Whether the declared limit is likely to stop the run; null when it is not.
 * "Likely" is when even the low end is over it. "May" goes up to half again the
 * estimate, not to the top of the range, which for a chain is every step on its
 * dearest candidate. The estimate leans high next to the budget's own count:
 * a trial that timed out is priced here, and spends nothing there.
 */
function budgetNote(e: CostEstimate, budgetUsd: number | null): string | null {
  if (budgetUsd === null) return null;
  if (e.low > budgetUsd) return `likely to stop at its $${budgetUsd} budget before it finishes`;
  return e.usd * RANGE.known.high > budgetUsd ? `may reach its $${budgetUsd} budget before it finishes` : null;
}

/** The estimate as `plan` prints it and the dashboard shows it, first line first. */
export function estimateLines(e: CostEstimate | null, opts: { budgetUsd: number | null; reuse: boolean }): string[] {
  const ceiling = opts.budgetUsd === null ? "" : `; it stops at its $${opts.budgetUsd} budget`;
  if (e === null) return [`expected cost unknown: this task's earlier runs could not be read${ceiling}`];
  if (e.basis.trials === 0 && e.usd === 0 && e.unknown.length > 0) {
    if (e.basis.runs === 0) return [`expected cost unknown: no earlier run of this task to go by${ceiling}`];
    return [`expected cost unknown: its earlier runs do not say${ceiling}`, `not included: ${listed(e.unknown)}`];
  }
  const missing = e.unknown.length > 0;
  const head = `expected cost ${missing ? "at least " : "about "}${plain(e.usd)}${e.usd > 0 ? ` (likely ${plain(e.low)} to ${plain(e.high)}${missing ? ", plus what is not included" : ""})` : ""}${opts.reuse ? ", if nothing is reused" : ""}`;
  const parts = [...e.steps.map((s) => `${s.step} ${plain(s.usd)}`), ...(e.e2e ? [`end to end ${plain(e.e2e.usd)}`] : [])];
  const note = opts.reuse ? null : budgetNote(e, opts.budgetUsd);
  return [
    head,
    ...(note ? [note] : []),
    ...(parts.length > 1 ? [parts.join(" · ")] : []),
    `from ${e.basis.trials} earlier trial(s) of these candidates`,
    ...(e.borrowed.length > 0 ? [`a rough guess for ${listed(e.borrowed)}: never ran there, priced on the other candidates' tokens`] : []),
    ...(e.thin.length > 0 ? [`few earlier trials (under ${ENOUGH}) of ${listed(e.thin)}`] : []),
    ...(missing ? [`not included: ${listed(e.unknown)}`] : []),
  ];
}
