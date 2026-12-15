# Feature spec review

Two feature specs spec-kit wrote from the same finished PRD (`docs/PRD.md`,
not shown; the same for both). Both already pass the check: `spec.md` has its
mandatory sections. Judge what the check cannot see. Prefer the spec you
would rather plan and build from.

1. **faithful**: the spec says what the PRD says. Every page, rule, state
   and acceptance criterion of the PRD is carried over, with its `AC-*` id,
   and nothing is invented: a workflow, field or rule the PRD does not have
   is a defect even when it looks sensible.
2. **testable**: each requirement and acceptance scenario states an outcome
   someone could check (given, when, then, with the concrete values and
   states), not an intention.
3. **open-points**: what the PRD leaves open is named, with the assumption
   taken and why. Nothing the PRD already decides is asked again, and no
   `[NEEDS CLARIFICATION]` marker or template text is left.
4. **buildable**: a planner can start from it alone: entities, roles,
   edge cases and failure paths are specific, and it stays at what and why,
   leaving the stack and the API shape to the plan.

Length is not quality. A shorter spec that carries the PRD intact beats a
longer one that paraphrases it.
