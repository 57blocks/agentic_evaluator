/** Collects the votes on one pair (`judge.votes`), for a run's judging and `agenteval judge` alike. */

import { tally } from "../canon/votes.js";
import type { EvaluatorUsage } from "../canon/usage.js";
import type { JudgedPair } from "../judge.js";

/**
 * Asks until `want` votes are in, the `known` ones counted first. A vote that
 * fails ends the asking: with others in hand they decide, and `--reuse` asks
 * for the missing ones later; with none, the failure is the pair's. `goOn` is
 * read before each further vote, so a spent budget or a halt stops there too.
 */
export async function askVotes(opts: {
  want: number;
  known?: readonly JudgedPair[];
  ask: () => Promise<JudgedPair>;
  goOn?: () => boolean;
  /** Told of a failure the votes in hand outlive; returns what it cost. */
  onLost: (err: unknown) => EvaluatorUsage;
}): Promise<JudgedPair> {
  const known = (opts.known ?? []).slice(0, opts.want);
  const collect = async (votes: readonly JudgedPair[]): Promise<JudgedPair> => {
    if (votes.length >= opts.want || (votes.length > 0 && opts.goOn && !opts.goOn())) return tally(votes, opts.want);
    try {
      const vote = await opts.ask();
      return await collect([...votes, vote]);
    } catch (err) {
      if (votes.length === 0) throw err;
      return tally(votes, opts.want, [opts.onLost(err)]);
    }
  };
  return collect(known);
}
