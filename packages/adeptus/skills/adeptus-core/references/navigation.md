# Navigation policy

A navigation either waits at its origin (`commit: "when-ready"`, the default) or moves at once (`commit: "immediate"`). Both options live on the page or route.

## When-ready: keep the current screen

The current screen stays interactive while the next one loads. The element that started the navigation, usually a link, carries `data-navigation`:

- `"pending"` after a short delay while the data loads.
- `"committing"` once the data is ready and the screen is being drawn.
- `"failed"` when the load fails and the error stays at the origin.

```css
a[data-navigation="pending"] {
  opacity: 0.6;
  cursor: progress;
}
a[data-navigation="failed"] {
  text-decoration: line-through;
}
```

`onLoadError` chooses where a failed load is shown. `"origin"` keeps the current screen. `"destination"` moves to the new URL and renders the page's `screens.error`. A function chooses per error. In `Page.define`, annotate the function's parameter when the loader reads `params`, because the error type is not inferred there yet.

## Immediate: show a loading screen

`commit: "immediate"` changes the URL at once and renders `screens.loading` until the data arrives. A failure always shows at the destination.

```ts
import { Effect, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

class Closed extends Schema.TaggedError<Closed>()("Closed", { trail: Schema.String }, { httpApiStatus: 404 }) {
  get message() {
    return this.trail + " is closed"
  }
}
const loadTrail = Effect.fn("loadTrail")(function* (name: string) {
  if (name === "Dapa") return yield* new Closed({ trail: name })
  return "Notes for " + name
})
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, error: Closed, run: ({ params }) => loadTrail(params.name) },
  // Drawn on the server: a declared Closed answers the document with its 404.
  ssr: true,
  onLoadError: (error: Closed) => (error.trail === "Dapa" ? "destination" : "origin"),
  screens: { error: (_, ui) => ui.el("h1", { tabindex: -1, "data-router-focus": "" }, "This trail is closed") },
  view: (page, { el }) => el("h1", { tabindex: -1, "data-router-focus": "" }, page.data),
})
const report = Page.define({
  path: "/report",
  load: () => Effect.as(Effect.sleep("2 seconds"), "Ready"),
  commit: "immediate",
  screens: { loading: (_, ui) => ui.el("p", { role: "status" }, "Preparing the report…") },
  view: (page, { el }) => el("h1", {}, page.data),
})
export const app = App.define({ pages: [trail, report] })
```

A declared failure answers a server-rendered document, a query endpoint and an action with its schema's `httpApiStatus` annotation (400 to 599, checked where the schema is declared), or 422 without one; a failure the schema does not declare, or a defect, is a 500. `HttpApiError` classes and `HttpApiSchema.status` from `effect/http-api` set the same key. In `screens.error`, narrow `props.error._tag === "LoadFailed"` before reading `props.error.error`. `NotFound`, `InvalidSearch` and `InvalidRouteParams` describe the address instead.

## Follow a navigation in a component

`RouterStatus` from `@adeptus/core/web` exposes `status.link(href)` (`Idle`, `Loading` or `Failed`), `status.page`, and `status.navigation` (`Idle`, or `Pending` with `href` and `phase`) for a page-wide progress bar. `status.failure` is `Idle`, or `Failed` with `href` and `error` after a navigation that failed at its origin, until the next one has passed its guards. It also covers a navigation from code, which marks no link.

`status.refresh` is about data already on screen: `Idle`, or `Failed` with `failures` (each `key` and `error`) when a page or layout could not load again behind what it shows. See [Recover from a failed refresh](../../adeptus-fullstack/references/live-events.md#recover-from-a-failed-refresh).

```ts
import { Match } from "effect"
import { Page, RouterStatus } from "@adeptus/core/web"

export const Link = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }, { href }: { href: string; label: string }) => ({
      link: status.link(href),
      current: status.page,
    }),
  },
  ({ href, label }, _, ui, { link, current }) =>
    ui.el(
      "a",
      { href, "aria-current": current.href === href ? "page" : undefined },
      Match.value(link).pipe(
        Match.tag("Loading", () => "Opening…"),
        Match.tag("Idle", "Failed", () => label),
        Match.exhaustive,
      ),
    ),
)
```

## Test it

Fork `router.navigate(href)`, move the `TestClock`, then read `router.state`. During a `"when-ready"` navigation, `state.screen.href` is still the origin and `state.origin.phase` is `"pending"`. After a failure at the origin, `router.navigate` fails and `state.origin.phase` is `"failed"`. With `"immediate"`, `state.screen._tag` is `"Loading"` at the new href, then `"Ready"` or `"Failed"`. The recipe "Check what stays visible with Vitest" in the installed core package’s `AGENTS.md` shows the layers.

## Open a page again while it loads

A navigation joins a load of the same data that is already running, so a quick second click or a click after a prefetch sends no second request. Once the load has run for 10 seconds, a new navigation to it starts it again, unless something other than a navigation or a prefetch waits for it, such as a refresh behind the screen or a `get`. Following the link again therefore retries a request that hangs. It also restarts a slow one. A person who does not click again still waits: [limit how long the read may take](../../adeptus-fullstack/references/queries-and-streaming.md#limit-how-long-a-read-may-take).

## Prefetch

Warm a destination before it is followed: `data-router-prefetch="intent"` (hover or focus) or `"viewport"` on a link, `prefetch: "intent"` in the `start` or `WebRouter.layer` options for every link (the default is `"none"`), or `router.preload(href)` from code. A preload runs the destination's guards and fills the store through the cache without committing; a navigation that follows reuses it. A load nobody waits for any more is ended after a short grace period, aborting its `signal`.
