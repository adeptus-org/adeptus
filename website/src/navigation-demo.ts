import { Deferred, Effect, Fiber, Layer, Schema, Stream } from "effect"
import { Route, Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import { makeMemory, Navigation } from "@adeptus/core/navigation"
import { Page } from "@adeptus/core/web"

const click = (button: HTMLButtonElement) =>
  Effect.callback<void>((resume) => {
    const done = () => resume(Effect.void)
    button.addEventListener("click", done, { once: true })
    return Effect.sync(() => button.removeEventListener("click", done))
  })

const labels = {
  current: "On screen",
  pending: "Loading",
  next: "Next",
  skipped: "Skipped",
  past: "Visited",
  forward: "Forward",
}

export const navigationDemo = Page.ref<HTMLDivElement>()((panel) =>
  Effect.gen(function* () {
    const history = panel.querySelector("code")
    const status = panel.querySelector("p")
    const nodes = panel.querySelectorAll<HTMLElement>("[data-page]")
    const [now, wait, back, reset] = panel.querySelectorAll("button")
    if (!history || !status || !now || !wait || !back || !reset) return

    // Each attempt gets its own history. The two barriers put the second click
    // on either side of B's commit without relying on a timer.
    const run = Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const page = Route.define({
        id: "page",
        params: Schema.Struct({ slug: Schema.String }),
        load: ({ params }) =>
          Effect.gen(function* () {
            if (params.slug === "b") {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)
            }
            return params.slug
          }),
      })
      const memory = yield* makeMemory("https://app.test/a")
      const router = yield* Router.make({ routes: Route.tree([{ path: "/:slug", route: page }]) }).pipe(
        Effect.provideService(Navigation, memory.backend),
      )
      yield* router.firstScreen
      const draw = (message: string, ...buttons: HTMLButtonElement[]) => {
        const { screen, pending } = router.snapshot()
        const entries = memory.entries()
        history.textContent = entries.map((path) => path.slice(1).toUpperCase()).join(" → ")
        for (const node of nodes) {
          const path = "/" + node.dataset.page?.toLowerCase()
          const index = entries.indexOf(path)
          const state =
            screen.href === path
              ? "current"
              : pending?.href === path
                ? "pending"
                : index < 0
                  ? pending
                    ? "next"
                    : "skipped"
                  : index < memory.index()
                    ? "past"
                    : "forward"
          node.dataset.state = state
          const label = node.querySelector("small")
          if (label) label.textContent = labels[state]
        }
        status.textContent = message
        const focus = panel.contains(document.activeElement)
        for (const button of [now, wait, back, reset]) button.hidden = !buttons.includes(button)
        if (focus) buttons[0]?.focus({ preventScroll: true })
      }
      const loading = yield* Effect.forkChild(
        router.navigate("/b").pipe(Effect.catchTag("NavigationAborted", (error) => Effect.succeed(error))),
      )
      yield* Deferred.await(started)
      draw("A is still on screen. When should C open?", now, wait)
      const interrupt = yield* Effect.raceFirst(click(now).pipe(Effect.as(true)), click(wait).pipe(Effect.as(false)))
      if (interrupt) yield* router.navigate("/c")
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.join(loading)
      if (!interrupt) yield* router.navigate("/c")
      draw(
        result._tag === "NavigationAborted"
          ? "C interrupted B. Only A and C entered history."
          : "B finished before C opened. All three pages entered history.",
        back,
        reset,
      )
      const goBack = yield* Effect.raceFirst(click(back).pipe(Effect.as(true)), click(reset).pipe(Effect.as(false)))
      if (goBack) {
        yield* router.back
        yield* Stream.runHead(
          router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.href !== "/c")),
        )
        draw(
          "Back returned to " + router.snapshot().screen.href.slice(1).toUpperCase() + ", the last page you saw.",
          reset,
        )
        yield* click(reset)
      }
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.none, Session.anonymous, Renderer.headless)))

    yield* run.pipe(
      Effect.forever,
      Effect.catchCause(() =>
        Effect.sync(() => {
          status.textContent = "The demo couldn’t start. Reload the page to try again."
          now.hidden = wait.hidden = back.hidden = reset.hidden = true
        }),
      ),
      Effect.forkScoped,
    )
  }),
)
