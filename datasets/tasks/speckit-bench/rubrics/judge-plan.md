# Implementation plan review

Two implementation plans for the same product, each written from its own
run's feature spec, with the same given inputs: the stack decision in
`docs/DESIGN.md`, the API contract `_contracts/api-routes.json` and the UI
anchors `UI_CONTRACT.md` (given, not shown, the same for both). The two runs
used different command templates: one may spread the plan over several files
(research, data model, contracts, quickstart), the other may keep it in one.
Judge what is decided and written down, wherever it is written. Prefer the
plan you would rather hand to the sessions that write the tasks and the code.

1. **decisions**: the choices a builder would otherwise make alone are made
   once and justified: project layout, auth and session, persistence and
   migrations, error shape, external integrations and their failure, how the
   app is run and tested locally. They follow the given design decisions and
   do not contradict them.
2. **contract**: the plan holds to the given API contract endpoint for
   endpoint (method, path, request, response, errors, auth), adds none and
   drops none, and is specific enough to code and test against.
3. **data**: the entities, fields, states and transitions the spec needs are
   set down, consistent with the contract.
4. **verifiable**: it says how to bring the app up and how each acceptance
   criterion will be tested, concretely.

More is not better, and more files are not better. A smaller plan whose
decisions are right and complete beats a larger one full of generic
boilerplate.
