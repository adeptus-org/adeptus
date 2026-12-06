# Models

What passes late between the router's parts, checked on models: each `.tla` is a
description of that logic in TLA+, small enough for
[everystate](https://www.npmjs.com/package/everystate) to try every order its events
can come in (`npm install -g everystate`). What it finds is the shortest order that
breaks a promise. Each module says at its head what it stands for, what it leaves
out, and the commit it was read against: passing says nothing of code changed since.

The `.cfg` of a model's own name is the code as it is; each other one beside it
changes one thing, said at its head.

| Model | Promise | Config | Result |
|---|---|---|---|
| `DataCache` | what is shown never counts a change twice | `DataCache.cfg` | fails |
| | an expired key is loaded again before it is drawn | `DataCache_expire.cfg` | fails |
| | a late answer never takes the value back | `DataCache_goesback.cfg` | fails |
| | the three, with the two fixes proposed | `DataCache_fixed.cfg` | passes |
| `ActionRuns` | the page's summary of an intent tells its latest run not interrupted | `ActionRuns.cfg` | fails |
| `Navigations` | at rest: no pending left, every `navigate` answered, the screen is the URL's | `Navigations.cfg` (with Back and Stop) | fails |
| | the same, links and `navigate` only | `Navigations_pushes.cfg` | passes |
| | the same, with the gap between a resolved precommit and the commit | `Navigations_precommit.cfg` | fails |
| | the same, with the gap between the `shown` check and the publish | `Navigations_claim.cfg` | fails |

```sh
everystate specs/DataCache.tla
everystate -config specs/DataCache_expire.cfg specs/DataCache.tla
everystate -config specs/DataCache_goesback.cfg specs/DataCache.tla
everystate -config specs/DataCache_fixed.cfg specs/DataCache.tla
everystate specs/ActionRuns.tla
everystate specs/Navigations.tla
everystate -config specs/Navigations_pushes.cfg specs/Navigations.tla
everystate -config specs/Navigations_precommit.cfg specs/Navigations.tla
everystate -config specs/Navigations_claim.cfg specs/Navigations.tla
```

`confirm/findings.test.ts` replays each counterexample of the code as it is on the
code itself, and expects what the code does today (it passes while the bug is
there; a fix turns it red, and it then becomes a test of the fix):

```sh
npx vitest run --config specs/vitest.config.ts
```

The two gaps of `Navigations` are not replayed: they need the browser's own timing
(a navigation started in the microtasks between a resolved precommit handler and its
commit; a newer navigation drawn while an older one awaits `FiberSet.clear`).
