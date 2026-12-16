#!/usr/bin/env node
/**
 * specify. Passes when the feature has a spec.md with the template's three
 * mandatory sections that is not the template itself and traces at least one
 * of the PRD's acceptance criteria. Score: the share that holds of the PRD's acceptance
 * criteria traced by id in spec.md (AC-01…, asked for in the prompt), plus
 * no template text or open [NEEDS CLARIFICATION] left.
 */

import { readFileSync } from "node:fs";
import { confirmArm, featureDir, featureFile, finish, finishScored, isUntouchedTemplate, leftovers } from "./lib.mjs";

confirmArm();
const spec = featureFile("spec.md");
if (!spec) finish(1, "no spec.md under the feature directory (.specify/feature.json, specs/*/)", { reason: "no spec" });
const SECTIONS = ["User Scenarios & Testing", "Requirements", "Success Criteria"];
const lacking = SECTIONS.filter((s) => !new RegExp(`^##\\s+${s.replace(/[&]/g, "\\$&")}`, "m").test(spec));
if (lacking.length) finish(1, `spec.md lacks mandatory section(s): ${lacking.join(", ")}`, { reason: "spec incomplete" });
if (isUntouchedTemplate(spec, "spec-template.md")) finish(1, "spec.md is spec-kit's template, unchanged", { reason: "template untouched" });

const prd = readFileSync("docs/PRD.md", "utf-8");
const acs = [...new Set(prd.match(/AC-\d+/g) ?? [])].sort();
if (acs.length && !acs.some((id) => new RegExp(`\\b${id}\\b`).test(spec))) finish(1, "spec.md traces none of the PRD's acceptance criteria", { reason: "spec incomplete" });
const left = leftovers(spec);
finishScored(`${featureDir()}/spec.md, ${spec.split("\n").length} lines`, [
  ...acs.map((id) => ({ name: id, ok: new RegExp(`\\b${id}\\b`).test(spec) })),
  { name: `template text left (${left.slice(0, 3).join(" ")})`, ok: left.length === 0 },
]);
