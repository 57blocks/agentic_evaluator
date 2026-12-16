# Implementation plan review

Two implementation plans spec-kit wrote for the same feature spec, with the
same given inputs: the stack decision in `docs/DESIGN.md`, the API contract
`_contracts/api-routes.json` and the UI anchors `UI_CONTRACT.md` (given, not
shown, the same for both). Both already pass the check: `plan.md` has a
Technical Context. Judge what the check cannot see. Prefer the plan you
would rather hand to the sessions that write the tasks and the code.

1. **decisions**: the choices a builder would otherwise make alone are made
   once and justified: project layout, auth and session, persistence and
   migrations, error shape, external integrations and their failure, how the
   app is run and tested locally. They follow the given design decisions and
   do not contradict them.
2. **contract**: `contracts/` matches the given API contract endpoint for
   endpoint (method, path, request, response, errors, auth), adds none and
   drops none, and is specific enough to code and test against.
3. **data**: `data-model.md` has the entities, fields, states and
   transitions the spec needs, consistent with the contract.
4. **verifiable**: `quickstart.md` and the plan say how to bring the app up
   and how each acceptance criterion will be tested, concretely.

More is not better. A smaller plan whose decisions are right and complete
beats a larger one full of generic boilerplate.
