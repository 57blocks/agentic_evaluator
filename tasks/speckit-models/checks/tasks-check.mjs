#!/usr/bin/env node
/**
 * tasks. Passes when the feature has a tasks.md with task lines that is not
 * spec-kit's template unchanged. Score: the
 * share that holds of the given contract's endpoints named in tasks.md, every
 * task line in spec-kit's own format (`- [ ] T001 [P] [US1] …`, ids unique),
 * and no template text left.
 */

import { confirmArm, endpoints, featureDir, featureFile, finish, finishScored, isUntouchedTemplate, leftovers, namesEndpoint } from "./lib.mjs";

confirmArm();
const tasks = featureFile("tasks.md");
if (!tasks) finish(1, "no tasks.md under the feature directory", { reason: "no tasks" });
const lines = tasks.split("\n").filter((l) => /^\s*- \[[ xX]\]/.test(l));
if (lines.length === 0) finish(1, "tasks.md has no task lines", { reason: "empty tasks" });
if (isUntouchedTemplate(tasks, "tasks-template.md")) finish(1, "tasks.md is spec-kit's template, unchanged", { reason: "template untouched" });

const ids = lines.map((l) => /^\s*- \[[ xX]\] (T\d{3,})\b/.exec(l)?.[1]);
const malformed = ids.filter((id) => !id).length;
const unique = new Set(ids.filter(Boolean)).size === ids.filter(Boolean).length;
const left = leftovers(tasks);
finishScored(`${featureDir()}/tasks.md, ${lines.length} tasks`, [
  ...endpoints().map((e) => ({ name: `${e.method} ${e.endpoint}`, ok: namesEndpoint(tasks, e) })),
  { name: `task format (${malformed} line(s) without a T-id${unique ? "" : ", duplicate ids"})`, ok: malformed === 0 && unique },
  { name: `template text left (${left.slice(0, 3).join(" ")})`, ok: left.length === 0 },
]);
