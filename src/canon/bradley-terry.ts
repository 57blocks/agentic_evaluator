/**
 * Bradley-Terry strengths from pairwise verdicts.
 *
 * When every candidate meets every other (all-pairs), the share of matches a
 * candidate won ranks them fairly. When the judge compared only some pairs
 * (each against a reference, a Swiss tournament, a knockout), candidates faced
 * different opponents, and a raw win rate would reward an easy draw. The fit
 * gives each candidate a strength p such that P(i beats j) = pᵢ / (pᵢ + pⱼ),
 * using every verdict, direct or not.
 *
 * Ties count as half a win to each side. Strengths are fitted on a log scale
 * (θ = log p) with a Gaussian prior, θ ~ N(0, PRIOR_SD²): the maximum a
 * posteriori fit. The prior keeps every strength finite when a judge is
 * perfectly consistent (an unbeaten champion, a winless last place), where
 * the plain fit has no solution and an iterative one stops wherever its cap
 * falls. It is weak next to real data: thirty games between two candidates
 * outweigh it. Damped Newton steps on the concave objective (each move
 * capped, with a line search so the objective never falls) converge in a
 * handful of steps on ordinary data and reliably on sparse, lopsided data.
 *
 * What a fit cannot do is invent comparisons. In a knockout, a candidate that
 * lost its only match to the champion stays near the middle of the field: no
 * verdict says how it compares with the others. Below the top, a knockout's
 * order says little; GAPS.md says so.
 *
 * The score reported is the expected share against the rest of the field,
 * mean over j ≠ i of σ(θᵢ − θⱼ), in 0–1: read like a win rate, and close to
 * the raw win rate (a tie counting half) when every pair was compared.
 */

export interface Verdict {
  a: string;
  b: string;
  winner: "a" | "b" | "tie";
}

/** Standard deviation of the prior on log-strength. */
const PRIOR_SD = 2;
const MAX_NEWTON_STEPS = 500;
/**
 * Stop once no candidate's expected wins are further than this, per verdict,
 * from its posterior target: relative, since the gradient's rounding noise
 * grows with the number of verdicts.
 */
const GRADIENT_TOLERANCE = 1e-12;
/**
 * Largest move of any log-strength in one step. Newton's full step overshoots
 * on sparse, lopsided data (hundreds of one-way verdicts per pair) and can
 * cycle; a capped step plus a line search climbs the concave objective every
 * time.
 */
const MAX_STEP = 1;
/**
 * Scores are rounded to this: the fit sums each player's terms in its own
 * order, so two identical records can differ in the last bit, and the
 * selector would break their tie on that noise instead of its own rules.
 */
const SCORE_PRECISION = 1e9;

const logistic = (x: number): number => 1 / (1 + Math.exp(-x));

/** Expected share against the field (0–1) per candidate compared at least once; others are absent. */
export function bradleyTerryScores(verdicts: readonly Verdict[]): Map<string, number> {
  const players = [...new Set(verdicts.flatMap((v) => [v.a, v.b]))];
  if (players.length < 2) return new Map();
  const index = new Map(players.map((c, i) => [c, i]));
  const n = players.length;
  // wins[i]: i's wins, a tie counting half. games[i][j]: matches between i and j.
  const wins = new Array<number>(n).fill(0);
  const games = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  let compared = false;
  for (const v of verdicts) {
    const i = index.get(v.a)!;
    const j = index.get(v.b)!;
    if (i === j) continue;
    compared = true;
    games[i]![j]! += 1;
    games[j]![i]! += 1;
    if (v.winner === "a") wins[i]! += 1;
    else if (v.winner === "b") wins[j]! += 1;
    else {
      wins[i]! += 0.5;
      wins[j]! += 0.5;
    }
  }
  if (!compared) return new Map();

  const precision = 1 / (PRIOR_SD * PRIOR_SD);
  const total = verdicts.length;
  // log posterior: Σ wins·θ − Σ_{i<j} games·log(e^θi + e^θj) − precision/2 · Σ θ²
  const objective = (t: readonly number[]): number => {
    let l = 0;
    for (let i = 0; i < n; i++) {
      l += wins[i]! * t[i]! - (precision / 2) * t[i]! * t[i]!;
      for (let j = i + 1; j < n; j++) {
        const g = games[i]![j]!;
        if (g === 0) continue;
        const hi = Math.max(t[i]!, t[j]!);
        l -= g * (hi + Math.log(Math.exp(t[i]! - hi) + Math.exp(t[j]! - hi)));
      }
    }
    return l;
  };
  let theta = new Array<number>(n).fill(0);
  let current = objective(theta);
  for (let step = 0; step < MAX_NEWTON_STEPS; step++) {
    // Gradient and (negated, positive definite) Hessian of the log posterior.
    const grad = theta.map((t, i) => wins[i]! - precision * t);
    const hess = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? precision : 0)));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const g = games[i]![j]!;
        if (i === j || g === 0) continue;
        const q = logistic(theta[i]! - theta[j]!);
        grad[i]! -= g * q;
        hess[i]![i]! += g * q * (1 - q);
        hess[i]![j]! -= g * q * (1 - q);
      }
    }
    if (Math.max(...grad.map(Math.abs)) < GRADIENT_TOLERANCE * Math.max(1, total)) break;
    const delta = solve(hess, grad);
    const longest = Math.max(...delta.map(Math.abs));
    let alpha = longest > MAX_STEP ? MAX_STEP / longest : 1;
    // Backtrack until the step does not lower the objective (it is an ascent direction, so one exists).
    let next = theta.map((t, i) => t + alpha * delta[i]!);
    let value = objective(next);
    // Near the optimum a step gains less than the sum's rounding error; count
    // such a step as no loss, or the fit stops short and its scores depend on
    // the order the verdicts came in.
    const slack = 1e-12 * (1 + Math.abs(current));
    while (value < current - slack && alpha > 1e-6) {
      alpha /= 2;
      next = theta.map((t, i) => t + alpha * delta[i]!);
      value = objective(next);
    }
    if (value < current - slack) break;
    theta = next;
    current = value;
  }

  const out = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    let share = 0;
    for (let j = 0; j < n; j++) if (j !== i) share += logistic(theta[i]! - theta[j]!);
    out.set(players[i]!, Math.round((share / (n - 1)) * SCORE_PRECISION) / SCORE_PRECISION);
  }
  return out;
}

/** Solve A x = b by Gaussian elimination with partial pivoting (A is positive definite here). */
function solve(a: number[][], b: readonly number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    [m[c], m[pivot]] = [m[pivot]!, m[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = m[r]![c]! / m[c]![c]!;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r]![n]!;
    for (let k = r + 1; k < n; k++) sum -= m[r]![k]! * x[k]!;
    x[r] = sum / m[r]![r]!;
  }
  return x;
}
