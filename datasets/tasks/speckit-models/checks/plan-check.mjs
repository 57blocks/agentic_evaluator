#!/usr/bin/env node
/**
 * plan. Passes when the feature has a plan.md with a Technical Context that
 * is not spec-kit's template unchanged.
 * Score: the share that holds of the given contract's endpoints named
 * (method and path) somewhere in the feature's documents, the stack
 * choices docs/DESIGN.md fixes named in plan.md, and no template text left.
 */

import { existsSync, readFileSync } from "node:fs";
import { confirmArm, endpoints, featureDir, featureFile, featureText, finish, finishScored, isUntouchedTemplate, leftovers, namesEndpoint } from "./lib.mjs";

// The stack each input's docs/DESIGN.md fixes.
const STACK = ["Express", "React", "SQLite"];
const STACKS = { "bookclub-signup": STACK, "gear-lending": STACK, "clinic-booking": STACK };
const meta = existsSync("meta.json") ? JSON.parse(readFileSync("meta.json", "utf-8")) : {};
const stack = STACKS[meta.input];
if (!stack) finish(2, `no stack recorded for input ${JSON.stringify(meta.input)}`, { reason: "setup" });

confirmArm();
const plan = featureFile("plan.md");
if (!plan) finish(1, "no plan.md under the feature directory", { reason: "no plan" });
if (!/^##\s+Technical Context/m.test(plan)) finish(1, "plan.md has no Technical Context section", { reason: "plan incomplete" });
if (isUntouchedTemplate(plan, "plan-template.md")) finish(1, "plan.md is spec-kit's template, unchanged", { reason: "template untouched" });

const all = featureText();
const left = leftovers(plan);
finishScored(`${featureDir()}/plan.md, ${plan.split("\n").length} lines`, [
  ...endpoints().map((e) => ({ name: `${e.method} ${e.endpoint}`, ok: namesEndpoint(all, e) })),
  ...stack.map((s) => ({ name: `stack: ${s}`, ok: new RegExp(`\\b${s}\\b`, "i").test(plan) })),
  { name: `template text left (${left.slice(0, 3).join(" ")})`, ok: left.length === 0 },
]);
