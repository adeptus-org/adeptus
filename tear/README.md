# Tear models for effect-router

Model tests ([tear](https://github.com/anomalyco/tear)) that drive the real router
(`packages/effect-router/src`, working tree as is) over a memory history. Every load
and action run waits on a gate the test opens (`support/app.ts`, `holder`), so the
order in which loads and actions end is tear's seeded choice, and a failure replays
exactly from its `tpbt1_` token.

This folder is self-contained: its own `package.json` and `node_modules`, outside the
workspace's test globs and tsconfig. Needs Bun on PATH.

```sh
cd tear
npm install
npx tear test navigation.tear.ts --runs 300
npx tear test reservations.tear.ts --runs 200
npx tear test scopes.tear.ts --runs 300          # masks the known bug below
TEAR_UNMASK=1 npx tear test scopes.tear.ts       # shows it
npx tear test optimism.tear.ts --runs 200
```

| Model | What it drives | Invariants |
|---|---|---|
| `navigation.tear.ts` | pushes, Back/Forward, reload; loads end ok/fail in any order; rounds of 2 | at rest: no pending, every `navigate` ends, screen href = URL, last committed push wins |
| `reservations.tear.ts` | `ShippedReservations` alone: reads, late arrivals, expiry, local writes, end of response, interrupted readers | each reservation settles once; nothing delivered after expiry or over a local write; no read waits after the response ends |
| `scopes.tear.ts` | layout with `provides`, pages reading it, a load that redirects into it | at rest exactly one live scope under the layout, none outside; the page's data was loaded with the live scope |
| `optimism.tear.ts` | optimistic `add`/`times` on a page whose layout reads the same query; runs refused or done in any order; loads held; moves away and back | page and layout always agree; at rest every action ended and the screen shows the server's value |

Planted bugs (prove the models fail): `--plant-bug` on `navigation.tear.ts`
(a history that keeps Back/Forward from the router) and `reservations.tear.ts`
(the end of the response is lost).

## Found: a page's load runs with a `provides` instance the screen does not keep

`known-bug:load-with-stale-layout-scope` in `scopes.tear.ts`. Shrunk:

1. `navigate("/shop/y/a")` (the page's load starts, layout scope #1 built)
2. `navigate("/shop/y/a")` again (a double click): supersedes 1, builds scope #2,
   and joins the load already in flight for the same key
3. that load ends

The screen commits with data computed by `yield* Drawer` = instance #1, which is
released right after; the layout on screen (and the views and actions drawn under
it) hold instance #2. Same with `nav A; nav /; nav A` before the first load ends.

It breaks the documented contract of `provides` ("one instance while the layout
stays on screen, seen by its children's loads and actions"): whatever a load writes
into, or reads from, its layout's service is not what the screen's actions see.
Likely cause: loads are shared per key in `core/loads/Loads.ts` and keep the
context of the reader that started them, while each navigation builds its own
layout scope. Instance #1 also stays alive after its navigation was aborted, held
by the orphan load until it ends.
