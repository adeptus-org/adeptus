---
name: adeptus-interactions
description: Use when working on interactive Adeptus components, local state, shared preferences, keyboard and pointer input, timers, EventSource, WebSocket, live streams, browser widgets, or cleanup on navigation.
---

# Choose the lifetime of an interaction

If the task adds UI state, read [section 4 of the core skill](../adeptus-core/SKILL.md#4-draw-and-interact) first.

Read `AGENTS.md` beside the installed core manifest. Run `node -p "require.resolve('@adeptus/core/package.json')"` from the application directory to find it, including in hoisted workspaces. Determine what should survive a redraw, a sibling navigation and a reload.

- Start with the matching `@adeptus/ui` control. Read the UI package's `skills/adeptus-ui/SKILL.md`. Never draw a raw control the package covers. Use `ui.el` only for structure and native elements without a matching control.
- Hear clicks, keys, pointers and input with `on` in `ui.el` attrs or the control's callbacks, never with `addEventListener` on an element. Only what `on` cannot hear takes a listener, added in a `Page.ref` with its signal: `document.addEventListener("keydown", keys, { signal })` for the window, the document or `visualViewport`, `{ capture: true, signal }` to hear a press before the control does or a `toggle` that does not bubble, and `{ passive: true, signal }` for `wheel` and touch. Put what the handler changes in state and let the view draw it.
- For a single control use `Page.component` with local state and event handlers. For a value that should survive a reload in a shared link, use typed URL fields.
- For state shared across pages, provide an Effect service at their common layout. Use `SubscriptionRef` with component `uses` and `follows`. See [shared state](../adeptus-core/references/shared-state.md).
- If a browser API supplies data that views draw (EventSource, WebSocket, BroadcastChannel or polling), adapt it to an Effect Stream in a service. Keep status, tokens and tool calls in `SubscriptionRef` state. Set `provides` on the owning page or layout. Draw with `Page.component`, `uses` and `follows`. See [live server events](../adeptus-fullstack/references/live-events.md).
- For an object attached to one element (canvas, audio, map or terminal widget), use `Page.ref` or `Page.elementResource`. Scope listeners to the signal and release resources on abort.
- A ref must never build or patch DOM a view could draw. If a ref calls `createElement`, `append`, `setAttribute` or `classList`, or assigns `textContent`, `style` or `dataset`, keep that value in state and draw it with `ui.el` in the view instead. A ref may read its element, observe it and call `element.animate`. A third-party widget may manage its own subtree.
- Keep interpolation local when a value changes on every animation frame. Measure with DevTools `get_trace` and a browser performance trace before attributing a slowdown to redraws.
- To draw a running time, let a ref sleep until the text changes and then set the time in state, as below.
- Exercise keyboard and pointer paths, navigate away during work and return. Check for stale callbacks and duplicate subscriptions. The [interactive page example](../adeptus-core/references/interactive-pages.md) demonstrates these lifetimes with a timer.

## Keep typed text through a refresh

Where the text lives decides what a refresh does to it. `refreshAll` or `refresh(args)` of a query reads the data again and leaves the page in place: text and focus stay in every field the view still draws with the new data. The `reload()` of what `start` returns draws the page anew:

| Where the text lives                                       | Text after `reload()` | Focus after `reload()`             |
| ---------------------------------------------------------- | --------------------- | ---------------------------------- |
| A component in the page                                    | Lost                  | Lost                               |
| A component in the layout                                  | Kept                  | Kept                               |
| A service in the layout's `provides`, or passed to `start` | Kept                  | Lost when the field is in the page |

Prefer a query's refresh when someone may be typing. An app that runs inside another page can hear when to refresh in a layout service, so the outer page needs none of its queries:

```ts
import { Context, Effect, Layer, Schema, Stream } from "effect"
import { Query, Route } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"

/** What the outer page provides to `start`: one item each time the app should read again. */
export class Outer extends Context.Service<Outer, { readonly changes: Stream.Stream<void> }>()("panel/Outer") {}

export class Items extends Query.Service<Items>()("panel/Items", { success: Schema.Array(Schema.String) }) {}

const refreshing = Layer.effectDiscard(
  Effect.gen(function* () {
    const { changes } = yield* Outer
    yield* Effect.forkScoped(Stream.runForEach(changes, () => Items.refreshAll))
  }),
)
const items = Page.define({
  path: "/",
  query: () => Route.query(Items, {}),
  view: (page, ui) => ui.el("p", {}, page.data.join(", ")),
})
export const panel = App.layout({
  path: "/",
  pages: [items],
  provides: refreshing,
  view: (_, ui) => ui.outlet(),
})
```

## Contain a part that may throw

An error a view does not catch puts the page's error view in the place of the whole page, also when it comes from one small component drawn again for a ref it follows. When the rest of the page is worth keeping, catch it where the part is drawn. The fallback goes once the next value can be drawn.

```ts
import { Context, Result, Schema, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"

export class Sensor extends Context.Service<Sensor, { readonly latest: SubscriptionRef.SubscriptionRef<unknown> }>()(
  "panel/Sensor",
) {}

const reading = Schema.decodeUnknownSync(Schema.Struct({ degrees: Schema.Number }))

export const Reading = Page.component(
  { uses: { sensor: Sensor }, follows: ({ sensor }) => ({ latest: sensor.latest }) },
  (_: {}, _services, ui, { latest }) =>
    Result.match(
      Result.try(() => ui.el("p", {}, `${reading(latest).degrees} °C`)),
      {
        onSuccess: (drawn) => drawn,
        onFailure: () => ui.el("p", { role: "alert" }, "This reading cannot be shown"),
      },
    ),
)
```

Catch in the component that throws. One that follows a ref is drawn again by itself, so a `Result.try` in the page or layout around it does not run. An app that runs another's code cannot add one: it hears of the failure as a `Failed` screen in `subscribe`.

## Draw a running time

Send the server's time with the data and draw from it first, so the browser's first drawing is the same. The ref then reads the browser's clock, since the page may arrive much later than it was drawn, and again each time the minute changes.

```ts
import { Clock, Effect } from "effect"
import { Page } from "@adeptus/core/web"

const minute = 60_000

interface Tick {
  readonly since: number
  readonly set: (now: number) => Effect.Effect<void>
}

const tick = Page.ref<HTMLElement, Tick>()((_, { since, set }) =>
  Clock.currentTimeMillis.pipe(
    Effect.tap(set),
    Effect.flatMap((now) => Effect.sleep(minute - ((now - since) % minute))),
    Effect.forever,
  ),
)

export const Elapsed = Page.component(
  { state: ({ read }: { readonly since: number; readonly read: number }) => read },
  ({ since }, _, ui) => {
    const passed = ui.state.value - since
    return ui.el("span", { ref: tick({ since, set: ui.state.set }) }, `${Math.floor(passed / minute)} min`)
  },
)
```

## Share an element around children

A function that draws an element around its children takes them with this type. What each child needs then reaches the page, also when they use different services.

```ts
import { Page } from "@adeptus/core/web"

export const row = <const C extends ReadonlyArray<Page.TemplateNode<unknown, unknown>>>(
  ui: Page.TemplateUI,
  ...children: C
) => ui.el("div", { class: "row" }, ...children)
```
