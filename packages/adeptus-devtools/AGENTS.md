# @adeptus/devtools

## Think in screens

1. Describe the destination screen before splitting it into components.
2. Route.tree maps URL patterns to Route.define contracts.
3. Decode path params and search with Effect Schema.
4. Query defines a reusable read. Route.query selects its arguments.
5. Load the primary data once. Stream slower resources independently.
6. Allocate branch services in provides for the lifetime of their owner.
7. Screen describes what is visible during navigation.
8. Page.template draws loaded data. Page.component owns local interactions.
9. layerBrowser drives real history. start wires the browser app.
10. layerMemory drives the same navigation logic in isolation.

## Stop before translating a React or Next.js pattern

| Avoid | Use instead |
| --- | --- |
| fetch on component mount | Route.define({ query }) or resources |
| Shareable tab or filter in ui.state | Route search schema and typed links |
| Mock window.history or happy-dom for navigation | layerMemory and TestClock |
| Mutate the store for instant feedback | action({ optimistic }) returning new data |
| Browser service in a loader | Page.ref for client-only ClientNeeds |

## Public imports

- `@adeptus/core` — Route, Router, Query, Session, FormAction, Replay
- `@adeptus/core/navigation` — layerBrowser, layerMemory
- `@adeptus/core/web` — Page, WebRouter, Motion, PublicConfig, start
- `@adeptus/core/server` — ServerRouter, DocumentShell, ServerActions
- `@adeptus/core/server/http` — queryRoute, mount
- `effect` — Effect, Schema, Layer, Context, SubscriptionRef
- `effect/testing` — TestClock
- `@adeptus/devtools` — Devtools, Http, Transport
- `@adeptus/devtools/vite` — devtoolsBridge before routerPlugin from `@adeptus/core/vite`

In dev pass Devtools.layer({ root: "#view", bridge: import.meta.hot }) to start as devtools. Vite prints the MCP URL. Connect with `claude mcp add --transport http adeptus http://localhost:5173/__adeptus/mcp`. Select a list_tabs result, check get_hydration_report, call navigate (it waits for the navigation to end), then inspect get_bottleneck, get_trace with view: "summary", get_console and get_dom. Use set_chaos_rule only in an isolated tab. Clear rules and release holds afterwards. Save export_vitest output under test/ and run it.

## Record an observed HTTP revalidation

```ts
import { Http } from "@adeptus/devtools"
import { Effect } from "effect"

export const record = Effect.fn("record")(
  function* (originStatus: 304 | null) {
    // Pass 304 only with a correlated origin receipt.
    yield* Http.record({
      route: "catalog",
      cacheLayer: "browser",
      fetchStatus: 200,
      originStatus,
      representation: originStatus === 304 ? "reused" : "unobserved",
    })
  },
)
```

## Track a sequenced feed in its owning scope

```ts
import { Transport } from "@adeptus/devtools"
import { Effect } from "effect"

export const observe = Effect.gen(function* () {
  const { feed } = yield* Transport.observe("dashboard", { feed: "sse" })
  feed.connecting()
  return {
    onOpen: () => feed.open(),
    onAccepted: (sequence: number) => feed.sequenced({ sequence }),
    onDisconnect: () => feed.closed(),
    onRetry: () => feed.connecting(),
  }
})

// Keep the same observer across retries within this mount.
```

## Read a project by URL

```ts
import { Effect, Schema } from "effect"
import { Query, Route } from "@adeptus/core"
import { Page } from "@adeptus/core/web"

const Project = Query.define("app/Project", {
  args: { id: Schema.String },
  success: Schema.String,
  fetch: ({ id }) => Effect.succeed("Project " + id),
})
export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  query: ({ params }) => Route.query(Project, params),
})
export const detail = Page.template(project, (page, { el }) =>
  el("h1", {}, page.data),
)
```

## Bind a screen and its transition

```ts
import { Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { Motion, Page, WebRouter } from "@adeptus/core/web"

const home = Route.define({
  id: "home", dataSchema: Schema.String, load: () => Effect.succeed("Home"),
})
const tree = Route.tree([{ path: "/", route: home }])
class App extends Router.Service<App>()("app/Router", tree) {}

export const app = WebRouter.define({
  router: App,
  pages: {
    home: {
      views: { ready: Page.template(home, (p, ui) => ui.el("h1", {}, p.data)) },
      enter: Motion.fadeIn({ duration: 200 }),
    },
  },
})
```

## Check a delayed navigation with Vitest

```ts
import { Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Route, Router, Session } from "@adeptus/core"
import { layerMemory } from "@adeptus/core/navigation"
import { Renderer, Store } from "@adeptus/core/advanced"
import { expect, test } from "vitest"
const slow = Route.define({
  id: "slow", dataSchema: Schema.String,
  load: () => Effect.as(Effect.sleep("1 second"), "done"),
})
const tree = Route.tree([{ path: "/slow", route: slow }])
class App extends Router.Service<App>()("test/App", tree) {}

test("publishes the delayed screen", async () => {
  const services = App.layer.pipe(Layer.provide(Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)))
  await Effect.runPromise(Effect.gen(function* () {
    const router = yield* App
    const task = yield* Effect.forkChild(router.navigate("/slow"))
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(task)
    const screen = (yield* router.state).screen
    expect(screen._tag).toBe("Ready")
    expect(screen.href).toBe("/slow")
  }).pipe(Effect.provide(services), Effect.provide(TestClock.layer())))
})
```
