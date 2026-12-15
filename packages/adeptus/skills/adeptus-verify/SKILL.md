---
name: adeptus-verify
description: Use when testing an Adeptus app (navigation, loaders, failures, superseded navigations, cache reuse) with Vitest, layerMemory and TestClock, or when inspecting a running Adeptus dev server through the DevTools MCP endpoint /__adeptus/mcp (list_tabs, get_snapshot, get_trace, chaos rules, Replay.toVitest).
---

# Verify an Adeptus app

Read `node_modules/@adeptus/core/AGENTS.md` first. It matches the installed version.

## Deterministic tests

Run the router without a document: `Router.make({ routes: app.tree })` with `layerMemory`, `Session.anonymous`, `Store.none` and `Renderer.headless`. Fork navigations, move the `TestClock` and read `router.state`.

```ts
import { Effect, Exit, Fiber, Layer, Schema, type Scope } from "effect"
import { TestClock } from "effect/testing"
import { Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import { layerMemory } from "@adeptus/core/navigation"
import { App, Page } from "@adeptus/core/web"
import { expect, test } from "vitest"

class Closed extends Schema.TaggedError<Closed>()("Closed", { trail: Schema.String }) {
  get message() {
    return this.trail + " is closed"
  }
}
const loadTrail = Effect.fn("loadTrail")(function* (name: string) {
  yield* Effect.sleep("1 second")
  if (name === "Dapa") return yield* new Closed({ trail: name })
  return "Notes for " + name
})
const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => loadTrail(params.name),
  view: (page, { el }) => el("h1", {}, page.data),
})
const app = App.define({ pages: [home, trail] })
const services = Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)
const mount = Router.make({ routes: app.tree }).pipe(Effect.tap((router) => router.firstScreen))
const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof services> | Scope.Scope>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(services), Effect.provide(TestClock.layer())))

test("a failed load stays at its origin", () =>
  run(
    Effect.gen(function* () {
      const router = yield* mount
      const task = yield* Effect.forkChild(router.navigate("/trails/Dapa"))
      yield* TestClock.adjust("1 second")
      expect(Exit.isFailure(yield* Fiber.await(task))).toBe(true)
      const state = yield* router.state
      expect(state.screen.href).toBe("/")
      expect(state.origin?.phase).toBe("failed")
    }),
  ))

test("only the latest navigation publishes", () =>
  run(
    Effect.gen(function* () {
      const router = yield* mount
      yield* Effect.forkChild(router.navigate("/trails/Pance"))
      const latest = yield* Effect.forkChild(router.navigate("/trails/Calima"))
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(latest)
      expect((yield* router.state).screen.href).toBe("/trails/Calima")
    }),
  ))
```

- Use `Store.ports(Cache.memory)`, with `import * as Cache from "@adeptus/core/cache"`, instead of `Store.none` to test cache reuse and `staleTime`.
- Provide application services next to `services`. Test invalid params and search, `NotFound`, and a typed failure separately.
- `router.act(page, intent, href, fields)` runs an action without a form.

## Browser tests with Playwright

Click and wait for what the reader sees: the status text, the new heading. A form posted to an action is claimed as it is submitted, so its click starts no navigation and Playwright waits for none. A link's navigation is held until its data is ready, and Playwright's click waits for it to commit, as for any navigation. A form sent with `form.submit()` fires no `submit` event: the browser starts a navigation that the router cancels, and Chromium's automation keeps waiting for it. Send forms with `requestSubmit()` or a click.

## Live checks through the DevTools MCP

The starter enables `adeptus({ devtools: true })` and registers `.mcp.json`. Start `npm run dev` and open the app in a browser tab, then follow [references/mcp.md](references/mcp.md). Report live observations separately from test results.

## Turn a recording into a test

Export the failing recording from the inspector, or call the MCP tool `export_vitest`. `Replay.toVitest(recording)` from `@adeptus/core` generates a Vitest file that imports `app` from `../src/app`, for a test saved in `test/`; pass `{ appImport, appExport, routes }` for another layout. Replace redacted fields with synthetic values, check the recording for secrets, and run the test before and after the fix.
