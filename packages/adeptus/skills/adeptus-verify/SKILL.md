---
name: adeptus-verify
description: Use when testing an Adeptus app (navigation, loaders, failures, superseded navigations, cache reuse, server documents and forms) with Vitest, @adeptus/core/testing and TestClock, or when inspecting a running Adeptus dev server through the DevTools MCP endpoint /__adeptus/mcp (list_tabs, get_snapshot, get_trace, chaos rules, Replay.toVitest).
---

# Verify an Adeptus app

Read `node_modules/@adeptus/core/AGENTS.md` first. It matches the installed version.

## Deterministic tests

`Testing.router(app, { url, services })` from `@adeptus/core/testing` runs the router without a document: a history in memory at `url` (`/` by default), a store that keeps nothing, an anonymous session and nothing drawing the screens. `services` is a Layer of what the pages read. It returns once the first screen is decided, and the router closes with the test's scope. Fork navigations, move the `TestClock` and read `router.state`.

```ts
import { Context, Effect, Exit, Fiber, Layer, Schema, type Scope } from "effect"
import { TestClock } from "effect/testing"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { expect, test } from "vitest"

class Closed extends Schema.TaggedError<Closed>()("Closed", { trail: Schema.String }) {
  get message() {
    return this.trail + " is closed"
  }
}
class Trails extends Context.Service<Trails, { readonly notes: (name: string) => Effect.Effect<string, Closed> }>()(
  "app/Trails",
) {}
const trails = Layer.succeed(
  Trails,
  Trails.of({
    notes: Effect.fn("Trails.notes")(function* (name: string) {
      yield* Effect.sleep("1 second")
      if (name === "Dapa") return yield* new Closed({ trail: name })
      return "Notes for " + name
    }),
  }),
)
const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.flatMap(Trails, (service) => service.notes(params.name)),
  view: (page, { el }) => el("h1", {}, page.data),
})
const app = App.define({ pages: [home, trail] })
const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(TestClock.layer())))

test("a failed load stays at its origin", () =>
  run(
    Effect.gen(function* () {
      const router = yield* Testing.router(app, { services: trails })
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
      const router = yield* Testing.router(app, { services: trails })
      yield* Effect.forkChild(router.navigate("/trails/Pance"))
      const latest = yield* Effect.forkChild(router.navigate("/trails/Calima"))
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(latest)
      expect((yield* router.state).screen.href).toBe("/trails/Calima")
    }),
  ))
```

- With `@effect/vitest`, `it.effect` provides the scope and the `TestClock`: write the same tests without `run`.
- The first screen waits for its loader too. To watch it load, fork `Testing.router(app, { url })` itself and move the clock before joining it.
- `services` replaces what the router stands on: add `Store.ports(Cache.memory)`, with `import * as Cache from "@adeptus/core/cache"` and `Store` from `@adeptus/core/advanced`, to test cache reuse and `staleTime`, or a `Session.fixed(id)` for a signed-in reader.
- Test invalid params and search, `NotFound`, and a typed failure separately.
- `router.act(page, intent, href, fields)` runs an action without a form.

## Server documents and forms in process

`Testing.server(app, { services, actions, queries })` answers requests as the built server entry does, with no Vite and no port. `server.fetch(path)` returns the `Response` for a document or a query endpoint; `server.submit(path, intent, fields)` posts a native form. `services` are built once for the server, so a document reads what an action wrote. Pass `requestLayer` for services built for each request, as `src/app.server.ts` does, and `shell` for the app's `index.html`.

```ts
import { Context, Effect, Layer, Ref, Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { ServerActions } from "@adeptus/core/server"
import { Testing } from "@adeptus/core/testing"
import { App, Page } from "@adeptus/core/web"
import { expect, test } from "vitest"

class Titles extends Context.Service<
  Titles,
  { readonly current: Effect.Effect<string>; readonly rename: (title: string) => Effect.Effect<void> }
>()("app/Titles") {}
const titles = Layer.effect(
  Titles,
  Effect.map(Ref.make("Atlas"), (title) =>
    Titles.of({ current: Ref.get(title), rename: (next) => Ref.set(title, next) }),
  ),
)
const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })) }),
  success: Schema.String,
  error: Schema.String,
})
const editor = Page.define({
  path: "/edit",
  load: () => Effect.flatMap(Titles, (service) => service.current),
  ssr: true,
  dataSchema: Schema.String,
  actions: { rename },
  view: (page, { el }) =>
    el(
      "form",
      { method: "post" },
      el("h1", {}, page.data),
      el("input", { name: "title", "aria-label": "Title" }),
      el("button", page.intent("rename"), "Rename"),
    ),
})
const app = App.define({ pages: [editor] })
const actions = ServerActions.forPage(editor, {
  rename: ({ input }) =>
    Effect.as(
      Effect.flatMap(Titles, (service) => service.rename(input.title)),
      input.title,
    ),
})

test("a saved title is in the next document", () =>
  Effect.gen(function* () {
    const server = yield* Testing.server(app, { services: titles, actions })
    const saved = yield* server.submit("/edit", "rename", { title: " Calima " })
    expect(saved.status).toBe(303)
    const refused = yield* server.submit("/edit", "rename", { title: "  " })
    expect(refused.status).toBe(422)
    yield* Effect.promise(async () => refused.body?.cancel())
    const document = yield* server.fetch("/edit")
    expect(yield* Effect.promise(() => document.text())).toContain("Calima")
  }).pipe(Effect.scoped, Effect.runPromise))
```

Read each body, or cancel it: a streamed document keeps its request open until then.

## Browser tests with Playwright

Click and wait for what the reader sees: the status text, the new heading. A form posted to an action is claimed as it is submitted, so its click starts no navigation and Playwright waits for none. A link's navigation is held until its data is ready, and Playwright's click waits for it to commit, as for any navigation. A form sent with `form.submit()` fires no `submit` event: the browser starts a navigation that the router cancels, and Chromium's automation keeps waiting for it. Send forms with `requestSubmit()` or a click.

## Live checks through the DevTools MCP

The starter enables `adeptus({ devtools: true })` and registers `.mcp.json`. Start `npm run dev` and open the app in a browser tab, then follow [references/mcp.md](references/mcp.md). Report live observations separately from test results.

## Turn a recording into a test

Export the failing recording from the inspector, or call the MCP tool `export_vitest`. `Replay.toVitest(recording)` from `@adeptus/core` generates a Vitest file that imports `app` from `../src/app`, for a test saved in `test/`; pass `{ appImport, appExport, routes }` for another layout. Replace redacted fields with synthetic values, check the recording for secrets, and run the test before and after the fix.
