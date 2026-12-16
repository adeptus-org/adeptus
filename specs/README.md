# Models

What passes late between the router's parts, checked on models: each `.tla` is a
description of that logic in TLA+, small enough for
[everystate](https://www.npmjs.com/package/everystate) to try every order its events
can come in (`npm install -g everystate`). What it finds is the shortest order that
breaks a promise. Each module says at its head what it stands for, what it leaves
out, and the commit it was read against: passing says nothing of code changed since.

The `.cfg` of a model's own name is the code as it is; each `_before` one is the code
before a fix, kept to see the check fail.

| Model           | Promise                                                                                                                                     | Code as it is  | Before the fix                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------- |
| `DataCache`     | what is shown never counts a change twice; an expired key is loaded again before it is drawn; a late answer never takes the value back      | passes         | `DataCache_before*.cfg` fail                         |
| `Publication`   | a pending or failed read leaves an accepted answer eligible to publish until another answer replaces it or the mount loses authority        | passes         | `Publication_before.cfg` fails                       |
| `CommitLock`    | no write runs while another hold has the cache's commit phase alone, a child fiber's that inherited a hold included                         | passes         | `CommitLock_before_inherit.cfg` fails                |
| `SharedStorage` | once an expiry of a tag has ended, no read of either cache over the storage is answered with a record the storage kept from before it       | the fix passes | `SharedStorage_before_install.cfg` fails             |
| `ActionRuns`    | the page's summary of an intent, and a button's state, tell the latest run not interrupted; a run never navigates once a newer one started  | passes         | `ActionRuns_before*.cfg` fail                        |
| `Navigations`   | at rest: no pending left, every `navigate` answered, the screen is the URL's (with Back, Stop, both timing gaps, and a push that redirects) | passes         | `Navigations_before*.cfg` fail, but `_before_pushes` |

A redirect is the history's to carry out, and the code has both ways: `Navigations.cfg`
is the navigation made anew (a history that holds nothing, or a browser that will not
take the navigation there), and `Navigations_history_redirects.cfg` the same browser
navigation going on to the target (the precommit controller's `redirect`). Both pass.

`CommitLock` is the cache's commit phase (`cache/session/CommitLock.ts`): two
holders that take it shared or alone, and a child fiber of each that inherits what
its parent holds and commits later, while that hold lasts or after it ended. A hold
is a section (`holding`): the child comes into it only while it is open (`within`),
and it is given back only once it closed and every fiber that came in has left.
`CommitLock_before_inherit.cfg` is the code before 4e64cea6, where the inherited
context alone made a child a holder: one started inside a hold writes beside the next
holder alone, as `test/data/expiry-background-write.test.ts` replays on the code.

`SharedStorage` is two caches over one storage (`cache/session/Lookups.ts`,
`Durable.ts`, `Expiry.ts`): one opens a stored record and checks its tags' expiry
epochs and its version, the other expires a tag, and the first installs the record.
An expiry moves the key's version only in a cache that knows the key; in another it
moves the tag's epoch alone. `SharedStorage_before_install.cfg` is the install that
rechecks the version only, and answers with the record the expiry made old.
`SharedStorage.cfg` is the fix as it is meant: the install checks the tags' epochs
too, in the same step as it installs, which the model takes as one indivisible
step. What a cache held in memory before another expired the tag is not the
promise's: that cache lets it go only when the key's own version moves (`Heard`).

`ActionRuns` also says when a run may navigate (`core/router/actions/Actions.ts`,
`performAction`): a save's destination is followed only while the run owns the
screen (`ownsScreen` in `AfterSave`), and a guard's redirect only as well with the
fix. `ActionRuns_before_redirect.cfg` is the redirect of a guard navigating
whatever happened since the run was sent: a navigation the user started while the
guards answered is taken back. `ActionRuns_before.cfg` is the run's word before the
fix of 2026-12-06, with no navigation.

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
and on every change to `specs/`, `tear/`, `packages/adeptus/src/core/router/` or
`packages/adeptus/src/cache/`. A pass there still says nothing of the code: each
counterexample of the code before its fix is replayed on the code by
`packages/adeptus/test/models/formal-findings.test.ts`, in the suite, and those of
the models added since by the regression tests of their fixes (the commit lock's by
`packages/adeptus/test/data/expiry-background-write.test.ts`).
