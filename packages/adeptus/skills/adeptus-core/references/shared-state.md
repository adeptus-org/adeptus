# Shared state and browser integrations

Choose the lifetime before wiring events. A route query can cache a gallery's catalog. A layout service owns a playback preference shared by the toolbar and gallery. A mounted element owns its canvas, audio context or third-party widget. Keep interpolation local to the renderer for values recalculated every animation frame, such as a playhead position between audio updates.

## Streams from EventSource, WebSocket and polling

Streamed reply text, tool calls and status are application state even when updates arrive quickly. Give the service below a scoped stream and let components follow its state. See [a complete server and browser example](../../adeptus-fullstack/references/live-events.md).

## Share one instance

This toolbar and page both follow the layout's preference. The layout stays mounted across its child pages. Give state to a child page instead when it should reset on departure.

```ts
import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { App, Page } from "@adeptus/core/web"
import { Switch } from "@adeptus/ui/switch"

class Playback extends Context.Service<
  Playback,
  {
    readonly muted: SubscriptionRef.SubscriptionRef<boolean>
    readonly setMuted: (value: boolean) => Effect.Effect<void>
  }
>()("gallery/Playback") {
  static readonly layer = Layer.effect(
    Playback,
    Effect.gen(function* () {
      const muted = yield* SubscriptionRef.make(true)
      return { muted, setMuted: (value: boolean) => SubscriptionRef.set(muted, value) }
    }),
  )
}

const Toolbar = Page.component(
  {
    state: () => ({ toggle: Switch.local({ id: "mute", checked: true }) }),
    uses: { player: Playback },
    follows: ({ player }) => ({ muted: player.muted }),
  },
  (_props: {}, { player }, ui, { muted }) => {
    const { toggle } = ui.state.value
    return toggle.render({ checked: muted, onCheckedChange: player.setMuted }, () =>
      Switch.Root(ui, toggle, {}, "Mute", Switch.Thumb(ui, toggle, {})),
    )
  },
)

const audio = Page.ref<HTMLAudioElement>()((element, tools, signal) =>
  Effect.gen(function* () {
    const player = yield* Playback
    tools.follow(
      player.muted,
      (value) => {
        element.muted = value
      },
      { until: signal },
    )
    signal.addEventListener("abort", () => element.pause(), { once: true })
  }),
)
const gallery = Page.define({
  path: "/",
  view: (_, ui) => ui.el("audio", { ref: audio(), controls: true, src: "/guide.mp3" }),
})
const shell = App.layout({
  path: "/",
  provides: Playback.layer,
  pages: [gallery],
  view: (_, ui) => ui.el("div", {}, Toolbar(ui, {}), ui.outlet()),
})
export const app = App.define({ pages: [shell] })
```

## Follow navigation directly

- In a component, use `uses` and `follows` with `RouterStatus`. See [navigation](navigation.md#follow-a-navigation-in-a-component).
- In a ref, use `tools.follow` for the same reactive values. For one link, `tools.linkState(href, listener, { until: signal })` also works. A raw `SubscriptionRef.changes` stream alone does not register the view as a holder of a link ref. The router can release it on the next navigation.
- Use `status.navigation` for the pending destination, `status.page` for the current screen and `status.link(href)` for a specific failure. Build the href with the same params and search as the link. A superseded navigation may leave a shared query running.
- Keep normal links as anchors. A retry button can call `nav.go(href)` with `Navigator` from `@adeptus/core/web`. A browser callback can use `tools.navigate(href)`. Keep DOM attributes for presentation and accessibility.

## Verify ownership

Navigate between siblings and back. Check that the layout preference survives, each widget has one live subscription, and leaving the owner releases its resources. Exercise failure after a successful navigation and retry. Check that an older request finishing late cannot change the current selection.
