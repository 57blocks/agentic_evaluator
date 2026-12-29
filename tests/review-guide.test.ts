/** What a reviewer reads: each dimension's meaning out of the rubric, and the page's own words. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { dimensionGuides } from "../src/canon/review-guide.js";
import { loadWorkflow } from "../src/spec/load-spec.js";
import { COPY } from "../src/demo/client/features/review/copy.js";
import { browserLang, langOf } from "../src/demo/client/features/review/lang.js";
import { nextOpen } from "../src/demo/client/features/review/useReview.js";

const ROOT = path.resolve(import.meta.dirname, "..");

test("a numbered bold item explains its dimension, whatever the case or separator", () => {
  const rubric = "Judge two notes.\n\n1. **Faithfulness** — nothing is\n   invented.\n2. **Flags ambiguity**: says what is open.\n3. **清晰**：用户看得懂，\n   知道要做什么。\n\nCompleteness is graded elsewhere.\n";

  assert.deepEqual(dimensionGuides(rubric, ["faithfulness", "flags-ambiguity", "清晰"]), {
    faithfulness: { name: "Faithfulness", text: "nothing is invented." },
    "flags-ambiguity": { name: "Flags ambiguity", text: "says what is open." },
    清晰: { name: "清晰", text: "用户看得懂，知道要做什么。" },
  });
});

test("a heading section explains its dimension, bullets kept on their own lines", () => {
  const rubric = "# Answers\n\nIntro.\n\n## caller-ready\n\nPlain words,\ndeciding fact first.\n\n- **Short** is\n  better.\n- No hedging.\n\n## other\n\nNot this.\n";

  assert.deepEqual(dimensionGuides(rubric, ["caller-ready"]), {
    "caller-ready": { name: "caller-ready", text: "Plain words, deciding fact first.\n• Short is better.\n• No hedging." },
  });
});

test("a dimension the rubric does not explain gets no entry", () => {
  assert.deepEqual(dimensionGuides("# No rubric\n\nclarity matters\n\n1. **clarity**\n", ["clarity", "tone"]), {});
});

test("an item that is not a dimension ends the one before it", () => {
  assert.deepEqual(dimensionGuides("1. **a** — first\n2. **b** — second\n", ["a"]), { a: { name: "a", text: "first" } });
});

test("a key in brackets names the dimension, and the page shows the words before it", () => {
  const rubric = "1. **分类正确（grouping）** — 放在该放的栏目里。\n2. **Tone (see the style guide)** — plain.\n\n## 看得懂 (clarity)\n\n知道要做什么。\n";

  assert.deepEqual(dimensionGuides(rubric, ["grouping", "clarity", "tone"]), {
    grouping: { name: "分类正确", text: "放在该放的栏目里。" },
    clarity: { name: "看得懂", text: "知道要做什么。" },
  });
});

for (const task of ["examples/tasks/compare-prompts", "datasets/tasks/coverage-qa-v1", "tasks/agb-breakdown"]) {
  test(`${task} tells its reviewer what to do and what every dimension means, without naming a candidate`, async () => {
    const [suite] = await loadWorkflow(path.join(ROOT, task, "spec.yaml"));
    assert.ok(suite.human?.instructions);
    const guides = dimensionGuides(await readFile(path.join(ROOT, task, suite.human.rubricFile), "utf-8"), suite.human.dimensions);

    assert.deepEqual(Object.keys(guides), suite.human.dimensions);
    for (const id of suite.candidates) assert.ok(!suite.human.instructions.includes(id), id);
  });
}

test("both languages say everything, and neither leans on this tool's own terms", () => {
  assert.deepEqual(Object.keys(COPY.zh).sort(), Object.keys(COPY.en).sort());
  assert.equal(COPY.zh.how.length, COPY.en.how.length);
  assert.doesNotMatch(JSON.stringify(COPY.en), /candidate|rubric|verdict|dimension|trial/i);
  assert.doesNotMatch(JSON.stringify(COPY.zh), /候选|维度|判定|试验/);
});

test("the page speaks the language of the task's instructions", () => {
  assert.equal(langOf("同一次软件更新的两版 release notes，你更愿意发布哪一版？"), "zh");
  assert.equal(langOf("Two plans for one product (商城). Which would you hand to your team?"), "en");
  assert.equal(langOf(""), "en");
  assert.equal(browserLang("zh-CN"), "zh");
  assert.equal(browserLang("en-US"), "en");
});

test("saving moves to the next open pair, then back to skipped ones, then stays", () => {
  const pairs = (...done: boolean[]) => done.map((d) => ({ verdict: d ? {} : null }));

  assert.equal(nextOpen(pairs(true, true, false), 0), 2);
  assert.equal(nextOpen(pairs(false, true, true), 2), 0);
  assert.equal(nextOpen(pairs(true, true), 1), 1);
});
