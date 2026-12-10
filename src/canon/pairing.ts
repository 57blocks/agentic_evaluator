/**
 * Which pairs of candidates the judge compares, per input.
 *
 * Judging every pair is O(n²): twelve candidates on seven inputs is 462 pairs
 * and about 920 judge calls. The other schemes compare fewer pairs, so the
 * matchups are no longer the same for every candidate:
 *
 *   all-pairs  every pair (the default, and what every run before this did)
 *   reference  each candidate against one reference candidate: n−1 pairs
 *   swiss      `rounds` rounds; each pairs candidates with similar records
 *              and never judges a pair twice: at most n/2 pairs a round
 *   knockout   single elimination, seeded per input (`seedOrder`): n−1 pairs
 *
 * Every match is still one order-swapped `pairwise-swap` judgement. Only the
 * schedule changes. Under any scheme but all-pairs, a raw win rate would
 * compare candidates that faced different opponents, so the ranking comes
 * from a Bradley-Terry fit over the same verdicts (canon/bradley-terry.ts).
 *
 * Pure: a schedule is a function of the candidates present on an input and
 * the results of earlier rounds on that input.
 */

/** How a step's judge picks the pairs it compares. */
export type Pairing =
  | { scheme: "all-pairs" }
  | { scheme: "reference"; reference: string }
  | { scheme: "swiss"; rounds: number }
  | { scheme: "knockout" };

export type PairingScheme = Pairing["scheme"];

export const ALL_PAIRS: Pairing = { scheme: "all-pairs" };

/** One comparison on one input. */
export interface Match {
  input: string;
  a: string;
  b: string;
}

/** A match's outcome: who the judge preferred, or null when no verdict came back (failed, skipped). */
export interface MatchResult extends Match {
  winner: "a" | "b" | "tie" | null;
}

/** True when the scheme compares every candidate with every other: a raw win rate is then fair. */
export function isCompleteDesign(pairing: Pairing | null | undefined): boolean {
  return !pairing || pairing.scheme === "all-pairs";
}

/** Swiss rounds when the spec leaves them out: enough to separate a winner, ⌈log₂ n⌉. */
export function defaultSwissRounds(candidates: number): number {
  return candidates < 2 ? 1 : Math.ceil(Math.log2(candidates));
}

/**
 * Pairs judged on one input with `n` candidates present, at most: a Swiss
 * round late in a long tournament may leave a pair that could only meet again
 * unjudged.
 */
export function pairsPerInput(pairing: Pairing | null | undefined, n: number): number {
  if (n < 2) return 0;
  const p = pairing ?? ALL_PAIRS;
  switch (p.scheme) {
    case "all-pairs":
      return (n * (n - 1)) / 2;
    case "reference":
    case "knockout":
      return n - 1;
    case "swiss":
      return Math.min(p.rounds, n - 1) * Math.floor(n / 2);
  }
}

/** The scheme in a few words, for the plan, the test plan and GAPS.md. */
export function describePairing(pairing: Pairing | null | undefined): string {
  const p = pairing ?? ALL_PAIRS;
  switch (p.scheme) {
    case "all-pairs":
      return "every pair";
    case "reference":
      return `each candidate against the reference ${p.reference}`;
    case "swiss":
      return `Swiss tournament, ${p.rounds} round(s)`;
    case "knockout":
      return "knockout, seeded per input";
  }
}

/**
 * The matches of one round on one input. Called first with no results, then
 * with each round's results in turn; an empty array means the input is done.
 */
export interface Schedule {
  next(previous: readonly MatchResult[]): Match[];
}

/**
 * A tournament's seeding on one input: the candidates shuffled by a
 * permutation keyed on the input's name. Seeding every input in spec order
 * let list position decide results: with equally strong candidates and a
 * judge that often splits on the order swap, the last-listed won a knockout
 * twice as often as the first (a tie sends the higher seed through, so top
 * seeds collect half-wins while bottom seeds must win outright). A different
 * order per input spreads that out; the same input always gets the same
 * order, so a run, its re-judge and the plan agree.
 */
export function seedOrder(input: string, candidates: readonly string[]): string[] {
  // FNV-1a over the input name, then mulberry32 for a Fisher-Yates shuffle.
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 0x01000193) >>> 0;
  const random = (): number => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...candidates];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** The schemes played in rounds, each depending on the last. */
export type Tournament = Extract<Pairing, { scheme: "swiss" | "knockout" }>;

/**
 * A tournament's schedule on one input. `present` is the candidates with an
 * output to judge there, in seeding order (core/pairing-run.ts passes
 * `seedOrder`); a candidate with none sits the tournament out (it is never
 * charged a loss for it). The one-round schemes have no schedule: they are
 * planned over every candidate (`staticPairs`), so a missing side is a
 * recorded skip, as it always was.
 */
export function scheduleFor(
  pairing: Tournament,
  input: string,
  present: readonly string[],
  /** An odd Swiss field's round-one bye; the bottom seed when absent or not present. */
  firstBye?: string,
): Schedule {
  return pairing.scheme === "swiss" ? swiss(input, present, pairing.rounds, firstBye) : knockout(input, present);
}

/** The pairs of a one-round scheme over `candidates`, in a stable order. */
export function staticPairs(pairing: Pairing, candidates: readonly string[]): Array<[string, string]> {
  if (pairing.scheme === "reference") {
    if (!candidates.includes(pairing.reference)) return [];
    return candidates.filter((c) => c !== pairing.reference).map((c): [string, string] => [c, pairing.reference]);
  }
  const out: Array<[string, string]> = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) out.push([candidates[i]!, candidates[j]!]);
  }
  return out;
}

// ── Swiss ────────────────────────────────────────────────────────────────────

/**
 * Swiss pairing. Round one pairs the top half of the seeding with the bottom
 * half (1 v n/2+1, …). Later rounds sort by points, then seed, and pair
 * neighbours that have not met yet. With an odd field the lowest-ranked
 * candidate that has not had a bye sits the round out; the bye scores a point
 * for pairing only, and is never a verdict. A tie or a lost match (the judge
 * failed) scores half to each side, so neither moves on a non-result.
 *
 * Late in a long tournament (past about n/2 rounds) a round may have no
 * pairing without someone meeting an opponent again. The pairing then keeps
 * rematches to the fewest it can find, and does not judge them: the judge
 * would read the same two outputs again and the fit would count one verdict
 * twice. The two sit the round out, half a point each, like a tie.
 */
function swiss(input: string, present: readonly string[], rounds: number, firstBye: string | undefined): Schedule {
  const seed = new Map(present.map((c, i) => [c, i]));
  const points = new Map(present.map((c) => [c, 0]));
  const met = new Set<string>();
  const hadBye = new Set<string>();
  const key = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  let played = 0;

  return {
    next(previous) {
      for (const r of previous) {
        const [pa, pb] = r.winner === "a" ? [1, 0] : r.winner === "b" ? [0, 1] : [0.5, 0.5];
        points.set(r.a, (points.get(r.a) ?? 0) + pa);
        points.set(r.b, (points.get(r.b) ?? 0) + pb);
      }
      const maxRounds = Math.min(rounds, present.length - 1);
      if (present.length < 2 || played >= maxRounds) return [];
      played += 1;

      let field = [...present];
      if (played > 1) {
        field.sort((x, y) => points.get(y)! - points.get(x)! || seed.get(x)! - seed.get(y)!);
      }
      if (field.length % 2 === 1) {
        // Round one's bye is the caller's pick (core/pairing-run.ts rotates it
        // across inputs, so nobody sits out every input's first round: with
        // `rounds: 1` they would never be judged at all).
        const bye = played === 1
          ? (firstBye !== undefined && field.includes(firstBye) ? firstBye : field[field.length - 1]!)
          : [...field].reverse().find((c) => !hadBye.has(c)) ?? field[field.length - 1]!;
        hadBye.add(bye);
        points.set(bye, points.get(bye)! + 1);
        field = field.filter((c) => c !== bye);
      }
      const pairs =
        played === 1
          ? field.slice(0, field.length / 2).map((c, i): [string, string] => [c, field[i + field.length / 2]!])
          : fewestRematches(field, (a, b) => met.has(key(a, b)));
      const matches: Match[] = [];
      for (const [a, b] of pairs) {
        if (met.has(key(a, b))) {
          points.set(a, points.get(a)! + 0.5);
          points.set(b, points.get(b)! + 0.5);
          continue;
        }
        met.add(key(a, b));
        matches.push({ input, a, b });
      }
      return matches;
    },
  };
}

/** Search steps one round's pairing may take before it settles for the best found so far. */
const PAIRING_SEARCH_STEPS = 200_000;

/**
 * Pair `field` (in rank order, even length) with as few rematches as the
 * search finds, each candidate as close to its rank neighbours as that
 * allows: partners are tried in rank order, unmet ones first. Branch and
 * bound, starting from pairing neighbours, and capped at
 * PAIRING_SEARCH_STEPS so a large field cannot stall a run; the result is
 * deterministic either way.
 */
export function fewestRematches(field: readonly string[], haveMet: (a: string, b: string) => boolean): Array<[string, string]> {
  const neighbours: Array<[string, string]> = [];
  for (let i = 0; i + 1 < field.length; i += 2) neighbours.push([field[i]!, field[i + 1]!]);
  let best = neighbours;
  let bestCost = neighbours.filter(([a, b]) => haveMet(a, b)).length;
  let steps = 0;
  const chosen: Array<[string, string]> = [];

  const search = (rest: readonly string[], cost: number): void => {
    if (bestCost === 0 || steps >= PAIRING_SEARCH_STEPS || cost >= bestCost) return;
    if (rest.length === 0) {
      best = [...chosen];
      bestCost = cost;
      return;
    }
    const [first, ...others] = rest;
    const order = [...others.keys()].sort((i, j) => Number(haveMet(first!, others[i]!)) - Number(haveMet(first!, others[j]!)) || i - j);
    for (const i of order) {
      steps += 1;
      const partner = others[i]!;
      chosen.push([first!, partner]);
      search([...others.slice(0, i), ...others.slice(i + 1)], cost + (haveMet(first!, partner) ? 1 : 0));
      chosen.pop();
      if (bestCost === 0 || steps >= PAIRING_SEARCH_STEPS) return;
    }
  };
  search(field, 0);
  return best;
}

// ── Knockout ─────────────────────────────────────────────────────────────────

/**
 * Bracket positions for `size` (a power of two) seeds, so seeds 1 and 2 can
 * only meet in the final: 4 → [1, 4, 2, 3], 8 → [1, 8, 4, 5, 2, 7, 3, 6].
 */
export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const m = order.length * 2;
    order = order.flatMap((s) => [s, m + 1 - s]);
  }
  return order;
}

/**
 * Single elimination, seeded in the order given (`seedOrder`'s per input). A field that is not a power
 * of two gives the top seeds a bye in round one. A tie, or a match with no
 * verdict, sends the higher seed through: the verdict is still recorded as
 * the judge gave it, only the bracket needs someone to advance.
 */
function knockout(input: string, present: readonly string[]): Schedule {
  const seed = new Map(present.map((c, i) => [c, i]));
  let size = 1;
  while (size < present.length) size *= 2;
  let slots: Array<string | null> = bracketOrder(size).map((s) => present[s - 1] ?? null);
  let pending: Match[] = [];

  return {
    next(previous) {
      if (present.length < 2) return [];
      if (pending.length > 0) {
        const advance = new Map<string, string>();
        for (const m of pending) {
          // A result may come back with its sides swapped; its winner is read from its own sides.
          const r = previous.find((x) => (x.a === m.a && x.b === m.b) || (x.a === m.b && x.b === m.a));
          const higher = seed.get(m.a)! <= seed.get(m.b)! ? m.a : m.b;
          const through = r?.winner === "a" ? r.a : r?.winner === "b" ? r.b : higher;
          advance.set(`${m.a}\u0000${m.b}`, through);
        }
        const next: Array<string | null> = [];
        for (let i = 0; i < slots.length; i += 2) {
          const x = slots[i] ?? null;
          const y = slots[i + 1] ?? null;
          next.push(x && y ? advance.get(`${x}\u0000${y}`) ?? null : x ?? y);
        }
        slots = next;
      }
      if (slots.filter((s) => s !== null).length < 2) return (pending = []);
      // Byes this round: one side empty. The bracket moves them through without a match.
      pending = [];
      for (let i = 0; i < slots.length; i += 2) {
        const x = slots[i] ?? null;
        const y = slots[i + 1] ?? null;
        if (x && y) pending.push({ input, a: x, b: y });
      }
      return pending;
    },
  };
}
