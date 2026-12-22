# Tear models for adeptus

Model tests ([tear](https://github.com/anomalyco/tear)) that drive the real router
(`packages/adeptus/src`, working tree as is) over a memory history. Every load
and action run waits on a gate the test opens (`support/app.ts`, `holder`), so the
order in which loads and actions end is tear's seeded choice, and a failure replays
exactly from its `tpbt1_` token.

This folder is self-contained: its own `package.json` and `node_modules`, outside the
workspace's test globs and tsconfig. Needs Bun on PATH.

```sh
npm ci --prefix tear
npm run qa:tear        # the four models below, as `npm test` in tear/ runs them
```

Each model has its own script in `package.json` (`npm run test:navigation` in
`tear/`, and so on) with the runs it is given in CI. The
[Models workflow](../.github/workflows/models.yml) runs them on Bun 1.3.12 every
Monday, by hand, and on every push to `main` that changes `specs/`, `tear/` or
`packages/adeptus/src/core/router/`. A run of all four takes about half an hour: each
step waits for the router's fibers through timers.

| Model                  | What it drives                                                                                                                           | Invariants                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `navigation.tear.ts`   | pushes, Back/Forward, reload; loads end ok/fail in any order; rounds of 2                                                                | at rest: no pending, every `navigate` ends, screen href = URL, last committed push wins                                    |
| `reservations.tear.ts` | `ShippedReservations` alone: reads, late arrivals, expiry, local writes, end of response, interrupted readers                            | each reservation settles once; nothing delivered after expiry or over a local write; no read waits after the response ends |
| `scopes.tear.ts`       | layout with `provides`, pages reading it, a load that redirects into it                                                                  | at rest exactly one live scope under the layout, none outside; the page's data was loaded with the live scope              |
| `optimism.tear.ts`     | optimistic `add`/`times` on a page whose layout reads the same query; runs refused or done in any order; loads held; moves away and back | page and layout always agree; at rest every action ended and the screen shows the server's value                           |

Planted bugs (prove the models fail): `--plant-bug` on `navigation.tear.ts`
(a history that keeps Back/Forward from the router) and `reservations.tear.ts`
(the end of the response is lost).

## Regression covered by the scope model

Two navigations to the same shop can join one running load. The navigation
that commits must display the same Drawer instance that load read. This also
applies when a visit to another route separates the two attempts.

Replay the original failure sequence with the invariant enabled:

```sh
npx tear test scopes.tear.ts --test layout-scopes --replay tpbt1_VFBCVAEBxCHC0aNX9EADAAQHAAAAAQACAAAECwAAAAEAAgAABQsAAAACAQIABwsAtRqjNw
```
