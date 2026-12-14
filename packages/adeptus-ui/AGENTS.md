# @adeptus/ui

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
- `@adeptus/ui/switch` — Switch. Import `@adeptus/ui/layer.css` once for layer styles.
- Follow shared refs with Page.component follows. Draw all switch parts inside toggle.render.
- Return an Effect from a control's callback, such as `onCheckedChange`; the control runs it. Never call `Effect.runSync` there.
- Every control has `make` (a scoped service) and `local` (Page.component state, controlled through `render`).
- Controls adapt `@ui-sdk/core`, an exact-pinned beta: read its behavior in `node_modules/@ui-sdk/core/docs/core.md`. The README lists every control's parts and elements, including the hidden form inputs.
- Show toasts with `Toast.success(...)`, `Toast.track(...)` from `@adeptus/ui/toast`, not `@ui-sdk/core/toast`.

## Provide a shared switch

```ts
import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { Switch } from "@adeptus/ui/switch"
import { Route } from "@adeptus/core"

const make = Effect.gen(function* () {
  const checked = yield* SubscriptionRef.make(false)
  const toggle = yield* Switch.make({
    id: "compact", checked: false,
    onCheckedChange: value => SubscriptionRef.set(checked, value),
  })
  return { checked, toggle }
})
export class Settings extends Context.Service<Settings, Effect.Success<typeof make>>()("app/Settings") {}
export const settings = Route.define({
  id: "settings",
  provides: () => Layer.effect(Settings, make),
})
```

## Keep a single switch local

Pass HTML attributes, `on` handlers and refs inside `attrs`. Use `slotProps` for a part's own inputs, such as `{ slotProps: { value: "activity" }, attrs: { class: "tab" } }` for `Tabs.Tab`.

```ts
import { Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

export const Compact = Page.component({
  state: () => ({
    checked: false,
    toggle: Switch.local({ id: "compact", checked: false }),
  }),
}, (_, __, ui) => {
  const { checked, toggle } = ui.state.value
  return toggle.render({
    checked,
    onCheckedChange: value =>
      ui.state.update(s => ({ ...s, checked: value })),
  }, () => Switch.Root(ui, toggle,
    { attrs: { class: "density", "aria-label": "Compact mode" } },
    Switch.Thumb(ui, toggle, { attrs: { class: "thumb" } }),
  ))
})
```

Style the button with `.density[aria-checked="true"]` and the thumb with `.thumb[data-checked]`. The root has `role="switch"`. Both parts emit either `data-checked` or `data-unchecked` and can also carry `data-disabled`, `data-readonly` or `data-required`. A switch emits no `data-state` attribute.

For other controls, check the selector table in this package's README or inspect the part's `data-slot` in the browser while changing its state. The “Naming” section in `node_modules/@ui-sdk/core/docs/core.md` covers the SDK's attribute conventions.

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
