# @adeptus/core

## Think in screens

For a new application, start with `App.define({ pages })` and `Page.define({ path, view })` in `src/app.ts`. Use `App.layout({ path, pages, view })` and render the active child with `ui.outlet()`. The `adeptus()` plugin handles development, build and preview. Add a server entry when you need request-scoped services or form actions.

For a form backed by a server, put the named `FormAction.define` contracts in the page's `actions` object. Render submit buttons with `page.intent(name)` and default-export `ServerActions.forPage(page, handlers)` from a `src/**/*.actions.server.ts` module. Provide dependencies in `src/app.server.ts`: `appLayer` is built once for the server and released on shutdown, `services` (a Layer or a function of the `Request`) is built for each request over it. For swappable writers export `ServerActions.service(page).bindings` and provide the same group's `Key`. Run `adeptus sync` before `tsc --noEmit` and include `src/.adeptus/*.ts`: it also checks that the browser entry provides every service its pages read. A custom `src/entry.server.ts` must import the generated actions or register `ServerActions.bind` explicitly. Keep the callback form of `actions` for optimistic updates and custom transports. The generated client composes `client.provide` with the endpoints exported as `queries`.

## Common page tasks

- Use `search: { q: Schema.optional(Schema.String) }` for a filter. Link from the same view with `page.hrefSelf({ search: { ...page.search, q } })`. This avoids a circular reference to the page being initialized. `Schema.UndefinedOr` keeps the key required when building links, even when the value is undefined.
- Redirect after a successful form with the third argument of `ServerActions.forPage`, for example `{ create: { redirect: result => app.href(detail, { id: result.id }) } }` or `{ remove: { redirect: "/" } }`. Use a same-origin destination. Omit the redirect to revalidate in place with JavaScript. Use `nativeRedirect` for a destination that only applies to native forms.
- Use `uses: { status: RouterStatus }` and `follows: ({ status }) => ({ action: status.action(editor, "create") })` in a component. Pass the descriptor that declares the action. TypeScript infers `action.result` on success. Read `action.message` on failure, `action.issues` for the fields the input schema refused, and `action.refusal` for the action's declared error. Spread `Form.field(action, { name, id }).control` on an input for `aria-invalid` and `aria-describedby`. If the page includes the component that observes it, annotate the page's view return type with `Page.TemplateRoot<RouterStatus>` to break the inference cycle.
- Use `status.page` and `status.link(href)` for current and pending navigation. Return `nav.go(href)` or `nav.back` from handlers with `uses: { nav: Navigator }`.
- Forms keep their values by default. To reset after a successful submission, import `Form` from `@adeptus/core/web` and put `ref: Form.resetOnSuccess()` on the submitting button. Clear controlled state in the form's `on.reset` handler. For an editor use `ui.el("textarea", { name: "body", value: text })`.
- Define page overrides in `Page.define({ screens: { loading, error }, ... })` with direct callbacks. In `screens.error`, a declared failure is `props.error.error` when `props.error._tag === "LoadFailed"`. Map that domain error to an HTTP response with `errorStatus: error => error instanceof Missing ? 404 : undefined`. A missing route already returns 404.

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
- `@adeptus/core/web` — App, Page, Form, WebRouter, Motion, Navigator, RouterStatus, PublicConfig, start
- `@adeptus/core/server` — createServerEntry, createFetchHandler, ServerRouter, DocumentShell, ServerActions, ResponseHeaders, signedCookieSession, SignedSession
- `@adeptus/core/node` — serve
- `@adeptus/core/worker` — createWorker
- `@adeptus/core/server/http` — queryRoute, mount
- `effect` — Effect, Schema, Layer, Context, SubscriptionRef
- `effect/testing` — TestClock
- `@adeptus/core/vite` — adeptus, routerPlugin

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

## Expose the same read to SSR and browser code

```ts
import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"
import { queryRoute } from "@adeptus/core/server/http"

export class Title extends Query.Service<Title>()("app/Title", {
  success: Schema.String,
  error: Schema.String,
}) {}

export const endpoint = Query.endpoint(Title, {
  path: "/_data/title",
  onTransportError: () => "Title unavailable",
})
export const server = Title.toLayer(() => Effect.succeed("Home"))
export const client = Title.toLayer(endpoint.fetch)
export const http = queryRoute(endpoint)
```

## Focus a heading on mount

```ts
import { Effect, Schema } from "effect"
import { Route } from "@adeptus/core"
import { Page } from "@adeptus/core/web"

const focus = Page.ref<HTMLHeadingElement>()((node) =>
  Effect.sync(() => node.focus()),
)
const detail = Route.define({
  id: "detail",
  dataSchema: Schema.String,
  load: () => Effect.succeed("Details"),
})

export const heading = Page.template(detail, (page, ui) =>
  ui.el("h1", { tabindex: -1, ref: focus() }, page.data),
)
```
