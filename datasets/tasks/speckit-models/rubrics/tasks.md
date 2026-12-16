# Task list review

Two task lists spec-kit wrote from the same spec, plan and contracts (not
shown; the same for both). Both already pass the check: `tasks.md` has task
lines. Judge what the check cannot see. Prefer the list you would rather
hand to the agent that implements it.

1. **granularity**: each task is one coherent unit a single session can
   finish and verify. Nothing is a whole feature crammed in; nothing is a
   fragment that only makes sense next to its neighbours.
2. **ordering**: dependencies follow what is really needed (schema before
   the endpoints that use it, shared pieces first). Tasks marked `[P]` can
   truly run in parallel; there are no needless chains.
3. **clarity**: an implementer can start from the task alone: its files,
   the endpoint or page it implements and how it is verified are specific,
   not "update the relevant files".
4. **coverage**: every endpoint of the contract, every page and every
   acceptance criterion is claimed by a task, with a test task for each
   criterion, and nothing outside the spec is added.

More tasks is not better. A smaller list that is clear and correctly
ordered beats a larger one.
