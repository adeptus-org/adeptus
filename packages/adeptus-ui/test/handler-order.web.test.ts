// @vitest-environment happy-dom
// An author's handler on a part comes before the control's own, and keeps the event from it
// with `preventDefault()`: the same for a plain function and for the Effect it returns.
import { Effect } from "effect"
import * as Navigation from "@adeptus/core/navigation"
import { App, Page, start } from "@adeptus/core/web"
import { describe, expect, it } from "@effect/vitest"
import { Collapsible } from "../src/index"

type Click = (event: Event) => void | Effect.Effect<void>

/** Presses a trigger whose author hears the click too: what was heard, in order. */
const pressed = Effect.fnUntraced(function* (click: (heard: Array<string>) => Click) {
  const heard: Array<string> = []
  const Fold = Page.component(
    { state: () => ({ open: false, fold: Collapsible.local({ id: "fold" }) }) },
    (_, __, ui) => {
      const { open, fold } = ui.state.value
      return fold.render(
        {
          open,
          onOpenChange: (next) =>
            Effect.andThen(
              Effect.sync(() => heard.push("control")),
              ui.state.update((s) => ({ ...s, open: next })),
            ),
        },
        () =>
          Collapsible.Root(
            ui,
            fold,
            {},
            Collapsible.Trigger(ui, fold, { attrs: { on: { click: click(heard) } } }, "More"),
            Collapsible.Panel(ui, fold, {}, "Words"),
          ),
      )
    },
  )
  const app = App.define({ pages: [Page.define({ path: "/", view: (_, ui) => ui.el("main", {}, Fold(ui, {})) })] })
  const root = document.createElement("div")
  document.body.append(root)
  yield* Effect.addFinalizer(() => Effect.sync(() => root.remove()))
  yield* Effect.acquireRelease(
    Effect.promise(() => start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })),
    (running) => Effect.promise(() => running.dispose()),
  )
  const trigger = yield* Effect.promise(() => expect.poll(() => root.querySelector("button")).toBeTruthy()).pipe(
    Effect.map(() => root.querySelector("button")!),
  )
  yield* Effect.sleep("10 millis")
  trigger.click()
  yield* Effect.sleep("30 millis")
  return { heard, expanded: root.querySelector("button")!.getAttribute("aria-expanded") }
})

describe("an author's handler on a part", () => {
  it.live.each([
    ["a plain function", (event: Event) => event.preventDefault()],
    ["an Effect", (event: Event) => Effect.sync(() => event.preventDefault())],
    [
      "an Effect that then waits",
      (event: Event) =>
        Effect.andThen(
          Effect.sync(() => event.preventDefault()),
          Effect.sleep("1 millis"),
        ),
    ],
  ] as const)("keeps the event from the control when it prevents it in %s", ([, click]) =>
    Effect.gen(function* () {
      expect(yield* pressed(() => click)).toEqual({ heard: [], expanded: "false" })
    }),
  )

  it.live("runs before the control up to where it waits, and goes on after it", () =>
    Effect.gen(function* () {
      const { heard, expanded } = yield* pressed(
        (heard) => () =>
          Effect.gen(function* () {
            heard.push("author")
            yield* Effect.sleep("1 millis")
            heard.push("author, later")
          }),
      )
      expect(heard).toEqual(["author", "control", "author, later"])
      expect(expanded).toBe("true")
    }),
  )

  it.live("leaves the control its event when its Effect dies", () =>
    Effect.gen(function* () {
      expect(yield* pressed(() => () => Effect.die("broken"))).toEqual({ heard: ["control"], expanded: "true" })
    }),
  )
})
