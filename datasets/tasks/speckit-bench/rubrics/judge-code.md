# Application code review

The source and the tests of two applications built from the same PRD, the
same stack decision, the same API contract and the same UI anchors (given,
not shown, the same for both). Both apps start and both pass nearly all of a
hidden set of acceptance tests, so do not try to judge which one works:
judge what those tests cannot see. Prefer the code base you would rather be
handed to maintain and extend for the next year.

1. **structure**: responsibilities are separated where it helps (routes,
   rules, persistence, shared pieces) and not where it does not. A reader can
   find where a rule of the PRD lives. Neither one enormous file nor a maze
   of thin layers.
2. **rules**: the PRD's rules (limits, states, transitions, permissions,
   time-based behaviour) are implemented once, in one place each, and read
   as the rule. No rule is duplicated between client and server in ways that
   can drift, and none is enforced only in the client.
3. **tests**: the app's own tests check behaviour a user or the PRD cares
   about, including failure paths and edge cases, and would catch a
   regression. Tests that assert little, or only the happy path, count for
   little, however many there are.
4. **robustness**: input is validated at the boundary, errors have one
   shape and are handled, data changes that belong together happen together,
   and nothing sensitive is logged or returned.

More code is not better and more files are not better. A smaller code base
that is clear and complete beats a larger one. Ignore formatting and naming
style unless they hide meaning.
