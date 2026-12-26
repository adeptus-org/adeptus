# Models

Model new concurrent algorithms in PlusCal in a `.pcal` file. Keep each
invariant beside the algorithm and put the parameters and expected checks
in its `.cfg` files. A label starts an atomic step. Place separate labels
around work that another writer or a collector may interrupt.

`npm run qa:specs` copies the models to a temporary directory, generates TLA+
with [everystate pcal](https://github.com/mattzcarey/everystate#pluscal)
and checks every configuration. The translator runs with `-nocfg` so the
controls keep their own settings. Commit the PlusCal source and configurations.
Existing standalone `.tla` models run unchanged. Each module describes a
bounded system. Runtime tests replay the failures against the implementation.

[Cache publication contracts](coherence/README.md) covers the scoped publication
algorithm, the controls for 073be0a2 and the rejected raw-token alternative.
The same runner checks both directories.

| Model              | Promise                                                                                                                                     | Target configuration             | Before the fix                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------- |
| `DataCache`        | what is shown never counts a change twice; an expired key is loaded again before it is drawn; a late answer never takes the value back      | passes                           | `DataCache_before*.cfg` fail                         |
| `Publication`      | a pending or failed read leaves an accepted answer eligible to publish until another answer replaces it or the mount loses authority        | passes                           | `Publication_before.cfg` fails                       |
| `LocalPublication` | a batch runs alone, the write and its dependent eviction appear together, and cancellation leaves a runnable queue                          | passes                           | `LocalPublication_before*.cfg` fail                  |
| `CommitLock`       | historical model of child fibers and inherited sections before the local publication refactor                                               | passes within its original scope | `CommitLock_before_inherit.cfg` fails                |
| `SharedStorage`    | cold installs check epochs, conditional writers consume a revision once, and the winning revision owns the payload or tombstone             | passes with early stamps         | `SharedStorage_before*.cfg` fail                     |
| `ActionRuns`       | the page's summary of an intent, and a button's state, tell the latest run not interrupted; a run never navigates once a newer one started  | passes                           | `ActionRuns_before*.cfg` fail                        |
| `Navigations`      | at rest: no pending left, every `navigate` answered, the screen is the URL's (with Back, Stop, both timing gaps, and a push that redirects) | passes                           | `Navigations_before*.cfg` fail, but `_before_pushes` |

A redirect is the history's to carry out, and the code has both ways: `Navigations.cfg`
is the navigation made anew (a history that holds nothing, or a browser that will not
take the navigation there), and `Navigations_history_redirects.cfg` the same browser
navigation going on to the target (the precommit controller's `redirect`). Both pass.

[Local publication](cache-coherence.md) models two independent writers and two
batches in one session. Preparation takes no publication permits. Each fiber
requests its own turn, including siblings started by one codec. The queue
abstracts admission and cancellation. Storage operations eventually return.
`LocalPublication_before_upgrade.cfg` admits a batch alongside a sibling that is
still writing. `LocalPublication_before_split.cfg` exposes a new value before
retiring its old projection. The runtime tests exercise both counterexamples
through storage adapters in `test/data/cache-interleavings.test.ts` and
`test/data/local-publication.test.ts`.

`CommitLock` preserves the earlier inherited-section model and the failure before
4e64cea6. It omits upgrades and sibling concurrency within a single section.
The implementation has since removed inherited permits.

`SharedStorage` is two caches over one storage (`cache/session/Lookups.ts`,
`Durable.ts`, `Publication.ts`): one opens a stored record and checks its tags' expiry
epochs and its version, the other expires a tag, and the first installs the record.
An expiry moves the key's version only in a cache that knows the key; in another it
moves the tag's epoch alone. `SharedStorage_before_install.cfg` is the install that
rechecks the version only, and answers with the record the expiry made old.
`SharedStorage.cfg` is the fix as it is meant: the install checks the tags' epochs
too, in the same step as it installs, which the model takes as one indivisible
step. A writer can prepare a value or a revocation. The CAS control accepts
two writers over the same revision and violates `SingleConsumer`. The split
control delays the payload after the revision moves. Even after all writers
finish, the last bytes can disagree with the winning decision and violate
`PayloadMatches`. The `Encoded` step lets an expiry intervene between starting
an adoption and finishing its codec. The `SharedStorage_late.cfg` control in
`coherence/` reproduces a stale response borrowing the new stamp. That directory
also models transitive dependencies, collection, checked errors and addresses.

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
# Generate and check with the same everystate release used for generation in CI.
npm exec --yes --package=everystate@0.4.12 -- npm run qa:specs

# With everystate on PATH, optionally select TLC for verification.
npm run qa:specs
TLA2TOOLS=path/to/tla2tools.jar npm run qa:specs
```

`scripts/check-models.mjs` runs every `.cfg` under `specs/` with its model and compares the result
with the outcome it lists for it: a pass for the target, a violation for each
`_before` one (but `_before_pushes`). A configuration it does not list fails the
check, so a new one is given its outcome there. Exit 0 is a pass, 12 an invariant
broken, 13 a property broken, for TLC and everystate alike; run time depends on the checker and the state space.

The [Models workflow](../.github/workflows/models.yml) runs the same check with TLC
v1.8.0 (our copy of `tla2tools.jar`, pinned by its SHA-256) on Java 21, every Monday, by hand,
and on every push to `main` that changes `specs/`, `tear/`, `packages/adeptus/src/core/router/` or
`packages/adeptus/src/cache/`. A pass there still says nothing of the code: each
counterexample of the code before its fix is replayed on the code by
`packages/adeptus/test/models/formal-findings.test.ts`, in the suite, and those of
the models added since by the regression tests of their fixes (the commit lock's by
`packages/adeptus/test/data/expiry-background-write.test.ts`).
