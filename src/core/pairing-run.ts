/**
 * Runs a step's pairing (canon/pairing.ts): which pairs to judge, in what
 * rounds, with the judge call supplied by the caller. Shared by a run's
 * judging (core/evaluate.ts) and `agenteval judge` (core/judge-run.ts) so
 * the two can never compare different pairs.
 *
 * One-round schemes (all-pairs, reference) are planned over every candidate:
 * a pair with a side that produced nothing is returned as missing, so the
 * caller can record it as not_evaluated, as it always has. Tournaments run
 * over the candidates with an output on that input; the others sit it out.
 * Rounds run in lockstep across inputs, every match of a round in parallel up
 * to `limit`; a tournament's next round needs the previous one's verdicts.
 */

import { ALL_PAIRS, scheduleFor, seedOrder, staticPairs, type Match, type MatchResult, type Pairing, type Schedule } from "../canon/pairing.js";
import type { SkippedPair } from "../canon/adapt.js";
import type { Winner } from "../types.js";
import { mapWithConcurrency } from "./generate.js";

export interface PairingRun<T> {
  /** Every match judged, with whatever the judge call returned (null when it gave no verdict). */
  judged: Array<{ match: Match; result: T | null }>;
  /** One-round schemes only: pairs not judged because a side produced nothing. */
  missing: SkippedPair[];
  /**
   * Tournaments that `proceed` stopped with rounds still to play, and the
   * rounds each had played (rounds in which the judge gave at least one
   * verdict on that input). Their later matches were never scheduled, so no
   * row can name them; GAPS.md says so instead (canon/write.ts).
   */
  cut: PairingCut[];
}

export interface PairingCut {
  input: string;
  rounds_played: number;
}

export async function runPairing<T>(opts: {
  pairing: Pairing | null | undefined;
  candidates: readonly string[];
  inputs: readonly string[];
  /** Whether a candidate has an output to judge on an input. */
  available: (candidate: string, input: string) => boolean;
  limit: number;
  /** Judge one match. Null: no verdict (failed, or skipped by budget or cancel). */
  judge: (match: Match) => Promise<T | null>;
  /** Null: the call returned but gave no verdict (it failed). */
  winnerOf: (result: T) => Winner | null;
  /** Checked before each later round that has matches to play; false ends every tournament where it stands. */
  proceed?: () => boolean;
}): Promise<PairingRun<T>> {
  const pairing = opts.pairing ?? ALL_PAIRS;
  const judged: PairingRun<T>["judged"] = [];
  const missing: SkippedPair[] = [];
  const cut: PairingCut[] = [];
  const roundsPlayed = new Map<string, number>();

  const schedules = new Map<string, Schedule>();
  if (pairing.scheme === "all-pairs" || pairing.scheme === "reference") {
    const pairs = staticPairs(pairing, opts.candidates);
    const matches: Match[] = [];
    // A reference this run does not have (`run --candidate` left it out): every
    // pair it would have judged is recorded as not judged, and why.
    if (pairing.scheme === "reference" && !opts.candidates.includes(pairing.reference)) {
      for (const input of opts.inputs) {
        for (const c of opts.candidates) missing.push({ input, a: c, b: pairing.reference, reason: `the reference ${pairing.reference} is not a candidate in this run` });
      }
    }
    for (const input of opts.inputs) {
      for (const [a, b] of pairs) {
        const absent = [a, b].filter((c) => !opts.available(c, input));
        if (absent.length > 0) missing.push({ input, a, b, reason: `no successful output from ${absent.join(" and ")}` });
        else matches.push({ input, a, b });
      }
    }
    let sent = false;
    schedules.set("", { next: () => (sent ? [] : ((sent = true), matches)) });
  } else {
    // Round one's Swiss bye goes to whoever has played the most round-one
    // matches so far across inputs (ties: walking up the spec order one place
    // per input). Counting byes alone would rest whoever was missing most
    // often, and a candidate absent from most inputs could then sit out the
    // only input it has. Knockout seeds byes itself and ignores this.
    const playedFirst = new Map<string, number>();
    opts.inputs.forEach((input, i) => {
      const present = opts.candidates.filter((c) => opts.available(c, input));
      let firstBye: string | undefined;
      if (pairing.scheme === "swiss" && present.length % 2 === 1) {
        const most = Math.max(...present.map((c) => playedFirst.get(c) ?? 0));
        const rotated = present.map((_, k) => present[present.length - 1 - ((i + k) % present.length)]!);
        firstBye = rotated.find((c) => (playedFirst.get(c) ?? 0) === most)!;
      }
      for (const c of present) if (c !== firstBye) playedFirst.set(c, (playedFirst.get(c) ?? 0) + 1);
      schedules.set(input, scheduleFor(pairing, input, seedOrder(input, present), firstBye));
    });
  }

  let previous = new Map<string, MatchResult[]>([...schedules.keys()].map((k) => [k, []]));
  for (let round = 0; ; round++) {
    const matches = [...schedules].flatMap(([key, s]) => s.next(previous.get(key) ?? []).map((m) => ({ key, m })));
    // Done: nothing left to stop. `proceed` is asked only when a round is
    // waiting, so a run that finished every round is never marked stopped.
    if (matches.length === 0) break;
    if (round > 0 && opts.proceed && !opts.proceed()) {
      for (const key of new Set(matches.map((x) => x.key))) cut.push({ input: key, rounds_played: roundsPlayed.get(key) ?? 0 });
      break;
    }
    const results = await mapWithConcurrency(matches, opts.limit, async ({ key, m }) => ({ key, m, result: await opts.judge(m) }));
    previous = new Map([...schedules.keys()].map((k) => [k, []]));
    for (const { key, m, result } of results) {
      judged.push({ match: m, result });
      previous.get(key)!.push({ ...m, winner: result === null ? null : opts.winnerOf(result) });
    }
    // A round counts as played on an input once the judge gave a verdict there.
    for (const [key, played] of previous) {
      if (played.some((r) => r.winner !== null)) roundsPlayed.set(key, (roundsPlayed.get(key) ?? 0) + 1);
    }
  }
  return { judged, missing, cut };
}
