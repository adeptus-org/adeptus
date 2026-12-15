# Models

What passes late between the router's parts, checked on models: each `.tla` is a
description of that logic in TLA+, small enough for
[everystate](https://www.npmjs.com/package/everystate) to try every order its events
can come in (`npm install -g everystate`). What it finds is the shortest order that
breaks a promise. Each module says at its head what it stands for, what it leaves
out, and the commit it was read against: passing says nothing of code changed since.

The `.cfg` of a model's own name is the code as it is; each `_before` one is the code
before a fix, kept to see the check fail.

| Model         | Promise                                                                                                                                     | Code as it is | Before the fix                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------- |
| `DataCache`   | what is shown never counts a change twice; an expired key is loaded again before it is drawn; a late answer never takes the value back      | passes        | `DataCache_before*.cfg` fail                         |
| `ActionRuns`  | the page's summary of an intent, and a button's state, tell the latest run not interrupted                                                  | passes        | `ActionRuns_before.cfg` fails                        |
| `Navigations` | at rest: no pending left, every `navigate` answered, the screen is the URL's (with Back, Stop, both timing gaps, and a push that redirects) | passes        | `Navigations_before*.cfg` fail, but `_before_pushes` |

A redirect is the history's to carry out, and the code has both ways: `Navigations.cfg`
is the navigation made anew (a history that holds nothing, or a browser that will not
take the navigation there), and `Navigations_history_redirects.cfg` the same browser
navigation going on to the target (the precommit controller's `redirect`). Both pass.

`DataCache` still models the optimistic patches the Store held (`patch`, `keep`,
`unpatch`). They are gone: an action's optimistic change is shown over the screen's
data, and the store never holds it, so its `ShownNotAhead` promise has nothing left to
check in the code, and the test that replayed its counterexample was retired with them.
Its expiry and late-answer promises still describe the Store.

```sh
npm run qa:specs                                       # with everystate on PATH
TLA2TOOLS=path/to/tla2tools.jar npm run qa:specs       # with TLC (Java 11 or newer)
```

`scripts/check-models.mjs` runs every `.cfg` with its model and compares the result
with the outcome it lists for it: a pass for the code as it is, a violation for each
`_before` one (but `_before_pushes`). A configuration it does not list fails the
check, so a new one is given its outcome there. Exit 0 is a pass, 12 an invariant
broken, 13 a property broken, for TLC and everystate alike; each configuration is
checked in well under a second.

The [Models workflow](../.github/workflows/models.yml) runs the same check with TLC
v1.8.0 (`tla2tools.jar`, pinned by its SHA-256) on Java 21, every Monday, by hand,
and on every change to `specs/`, `tear/` or `packages/adeptus/src/core/router/`. A
pass there still says nothing of the code: each counterexample of the code before
its fix is replayed on the code by `packages/adeptus/test/models/formal-findings.test.ts`,
in the suite.
