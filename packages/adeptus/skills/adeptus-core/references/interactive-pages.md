# Interactive pages

Start with a concrete journey. A reader can open a slide directly, press Play,
move between slides, open notes and leave the presentation. Decide what
survives each transition before you pick an API.

| Question                                                | Owner                                          | Check                                |
| ------------------------------------------------------- | ---------------------------------------------- | ------------------------------------ |
| Can a link reproduce the selection?                     | Page params or search and typed hrefs          | Reload slide two                     |
| Does one control own a draft or disclosure?             | Local state in `Page.component`                | Remount resets it                    |
| Must a preference survive sibling navigation?           | Service provided by their nearest `App.layout` | The next slide still plays           |
| Should this slide’s timer stop when its element leaves? | A slide ref with an abort signal               | Old timers never advance a new slide |
| Is it tied to one element, like a drag gesture?         | Element ref, local to that widget              | Dragging preserves the active route  |

## Share playback, scope the timer to a slide

Use a normal anchor for the visible link. The ref receives the same typed
destination as the anchor. A keyboard shortcut and a timer can navigate without
looking up a rendered link. The service owns the preference and the component
draws the label. When the final slide mounts, playback stops.

```ts
import { App, Navigator, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Context, Effect, Layer, Schema, SubscriptionRef } from "effect"

class Player extends Context.Service<
  Player,
  {
    readonly playing: SubscriptionRef.SubscriptionRef<boolean>
    readonly toggle: Effect.Effect<void>
    readonly pause: Effect.Effect<void>
  }
>()("slides/Player") {
  static readonly layer = Layer.effect(
    Player,
    Effect.gen(function* () {
      const playing = yield* SubscriptionRef.make(false)
      return {
        playing,
        toggle: SubscriptionRef.update(playing, (value) => !value),
        pause: SubscriptionRef.set(playing, false),
      }
    }),
  )
}

const Play = Page.component(
  {
    state: () => ({ play: Button.local({ id: "play-slides" }) }),
    uses: { player: Player },
    follows: ({ player }) => ({ active: player.playing }),
  },
  (_: {}, { player }, ui, { active }) => {
    const { play } = ui.state.value
    return play.render({}, () =>
      Button.Root(ui, play, { attrs: { on: { click: () => player.toggle } } }, active ? "Pause" : "Play"),
    )
  },
)

const slideRef = Page.ref<HTMLElement, { next: string | undefined }>()(
  Effect.fnUntraced(function* (node, { next }, tools, signal) {
    const player = yield* Player
    if (!next) return yield* player.pause
    let timer = 0
    tools.follow(
      player.playing,
      (active) => {
        clearTimeout(timer)
        if (active) timer = window.setTimeout(() => tools.navigate(next), 8000)
      },
      { until: signal },
    )
    signal.addEventListener("abort", () => clearTimeout(timer))
  }),
)

// The view hears the shortcut: a handler returns the navigation as an Effect.
const Slide = Page.component(
  { uses: { nav: Navigator } },
  (props: { readonly id: string; readonly next: string | undefined }, { nav }, ui) =>
    ui.el(
      "section",
      {
        ref: slideRef({ next: props.next }),
        tabindex: 0,
        on: {
          keydown: (event) => {
            if (event.key !== "ArrowRight" || event.target !== event.currentTarget || !props.next) return
            event.preventDefault()
            return nav.go(props.next)
          },
        },
      },
      ui.el("h1", {}, props.id),
      ...(props.next ? [Play(ui, {}), ui.el("a", { href: props.next }, "Next")] : []),
    ),
)

const slide = Page.define({
  path: "/slides/:id",
  params: { id: Schema.Literals(["first", "last"]) },
  view: (page, ui) => Slide(ui, { id: page.params.id, next: page.params.id === "first" ? lastSlide() : undefined }),
})
function lastSlide(): string {
  return app.href(slide, { id: "last" })
}
export const app = App.define({
  pages: [
    App.layout({
      path: "/slides",
      provides: Player.layer,
      pages: [slide],
      view: (_, ui) => ui.outlet(),
    }),
  ],
})
```

A typed helper with an explicit return type breaks the inference cycle when a
page links to itself. For another page already in scope, use `page.href` directly.

## Restart from the final slide

A component action runs in the lifetime of its view. A successful navigation
can dispose that view before a subsequent effect runs. If Replay should keep
playing on slide one, set the shared playback preference before navigating.
Handle navigation failure if the preference needs to be restored. Test Replay
from the last slide and check that the first timer advances exactly once.

## Keep the browser boundary small

- **Pan and zoom.** Hear the pointer events with `on` on the element that owns the camera and keep the camera in component state. The view derives the transform from it. Use pointer capture during a drag, clamp the scale and recompute fit with a `ResizeObserver` in a ref. Suppress the click after a drag. A canvas is the exception: its ref paints the frames. Promote coordinates to search only when they belong in shared links.
- **Dialogs.** Use `Dialog` from `@adeptus/ui/dialog`. Pause playback through the service before opening notes. Check that Escape closes the dialog and returns focus to its trigger.
- **Navigation.** Prefer anchors for destinations. In component handlers and effects use the Navigator service. In a ref's timers and observers use `tools.navigate`. For passive observation follow the relevant RouterStatus value with `tools.follow`. Never infer the current route from DOM mutations.
- **Teardown.** Bind listeners and subscriptions to the provided signal. Cancel timers, animation frames and external widgets on abort. A layout ref lives longer than its child page, so a child timer belongs on the child.

Read [shared state](shared-state.md) for ownership across layouts. Verify
keyboard, pointer, timer and reload behavior with the adeptus-verify skill.
