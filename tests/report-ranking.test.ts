import { test } from "node:test";
import assert from "node:assert/strict";
import { rankOnQuality, renderRanking, type RankRow } from "../src/report-ranking.js";

const row = (id: string, over: Partial<RankRow> = {}): RankRow => ({
  id, checkPass: 1, checkExecuted: 1, checkScore: null, winRate: null, record: { wins: 0, losses: 0, ties: 0 },
  costPerSuccess: 1, p50: 60_000, chosen: false, gated: false, ...over,
});

test("candidates are ranked on the required check, then its score, then the judge, then cost; a gated one is last", () => {
  const rows = [
    row("cheap", { costPerSuccess: 0.1 }),
    row("gated", { gated: true, checkScore: 1, winRate: 100 }),
    row("judge", { checkScore: 0.9, winRate: 100 }),
    row("score", { checkScore: 1, winRate: 0 }),
    row("failed", { checkPass: 0, checkScore: 1, winRate: 100 }),
    row("dear", { costPerSuccess: 9 }),
  ];

  assert.deepEqual(rankOnQuality(rows).map((r) => r.id), ["score", "judge", "cheap", "dear", "failed", "gated"]);
});

test("the ranking shows a bar per measure the step has, and leaves out a measure nobody has", () => {
  const judged = renderRanking([row("a", { checkScore: 0.96, winRate: 33, record: { wins: 1, losses: 2, ties: 0 } }), row("b", { checkScore: 1, winRate: 100, record: { wins: 3, losses: 0, ties: 0 }, chosen: true })]);

  assert.ok(judged.indexOf('class="cand">b ') > 0 && judged.indexOf('class="cand">b ') < judged.indexOf('class="cand">a '), "the better candidate is the first row");
  assert.match(judged, /Check score/);
  assert.match(judged, /3–0–0/);
  assert.match(judged, /recommended/);

  const plain = renderRanking([row("a"), row("b", { costPerSuccess: 0.2, chosen: true })]);

  assert.doesNotMatch(plain, /Check score|Judge win rate/);
  assert.match(plain, /level on quality/);
  assert.doesNotMatch(plain, /pill pass">recommended/, "the cheapest of a level field is not shown as the better candidate");
});

test("a pick that fell to cost between tied leaders is not shown as the better candidate", () => {
  const rows = [
    row("opus", { winRate: 33, record: { wins: 0, losses: 1, ties: 2 } }),
    row("haiku", { winRate: 67, record: { wins: 1, losses: 0, ties: 2 }, costPerSuccess: 0.07, chosen: true }),
    row("fable", { winRate: 67, record: { wins: 1, losses: 0, ties: 2 }, costPerSuccess: 3.5 }),
  ];

  assert.match(renderRanking(rows), /pill pass">recommended/, "the rows alone do not say the leaders tied");
  const html = renderRanking(rows, true);
  assert.match(html, /cheapest of the tied leaders/);
  assert.doesNotMatch(html, /pill pass">recommended/);
  assert.match(html, /the cheapest of them, not the better one/);
});

test("one candidate is nothing to rank", () => {
  assert.equal(renderRanking([row("only")]), "");
});
