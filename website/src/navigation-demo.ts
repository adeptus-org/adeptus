import { Context, Deferred, Effect, Fiber, Layer, Match, Queue, Schema, Stream, SubscriptionRef } from "effect"
import { Route, Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import { makeMemory, Navigation } from "@adeptus/core/navigation"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { RadioGroup } from "@adeptus/ui/radio"

type Commit = "when-ready" | "immediate"
type Stage = "current" | "pending" | "next" | "skipped" | "past" | "forward"
type Choice = "now" | "wait" | "back" | "reset"
const letters = ["A", "B", "C"] as const
type Letter = (typeof letters)[number]

const labels: Record<Stage, string> = {
  current: "On screen",
  pending: "Loading",
  next: "Next",
  skipped: "Skipped",
  past: "Visited",
  forward: "Forward",
}

/** What the demo shows: the history, each page's place in it, what happened, and the
 * buttons that can go on from there. */
interface Scene {
  readonly history: string
  readonly pages: Record<Letter, { readonly stage: Stage; readonly label: string }>
  readonly message: string
  readonly choices: ReadonlyArray<Choice>
  /** Moves on each time the buttons change after a choice, so focus can follow them. */
  readonly step: number
}

const opening: Scene = {
  history: "A",
  pages: {
    A: { stage: "current", label: labels.current },
    B: { stage: "pending", label: labels.pending },
    C: { stage: "next", label: labels.next },
  },
  message: "A stays on screen while B loads. If C opens first, Back goes straight to A.",
  choices: [],
  step: 0,
}

/** The history demo: a router of its own over a history in memory, which the reader
 * drives with its buttons. Choosing the navigation timing starts it again. */
export class HistoryDemo extends Context.Service<
  HistoryDemo,
  {
    readonly scene: SubscriptionRef.SubscriptionRef<Scene>
    readonly commit: SubscriptionRef.SubscriptionRef<Commit>
    readonly choose: (choice: Choice) => Effect.Effect<void>
    /** Runs the demo, from the start, until it is interrupted. */
    readonly run: Effect.Effect<void>
  }
>()("docs/HistoryDemo") {
  static readonly layer = Layer.effect(
    HistoryDemo,
    Effect.gen(function* () {
      const scene = yield* SubscriptionRef.make(opening)
      const commit = yield* SubscriptionRef.make<Commit>("when-ready")
      const choices = yield* Queue.unbounded<Choice>()

      /** The reader's next choice among `allowed`. */
      const chosen = <C extends Choice>(allowed: ReadonlyArray<C>) =>
        Queue.take(choices).pipe(
          Effect.repeat({ until: (choice): choice is C => allowed.some((one) => one === choice) }),
          Effect.map((choice) => choice as C), // `until` stopped on one of `allowed`.
        )

      // A fresh router for each run. Hold B's data so the commit policy alone determines
      // whether B enters history before the next click.
      const play = (policy: Commit) =>
        Effect.gen(function* () {
          const started = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const page = Route.define({
            id: "page",
            commit: policy,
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
          const ready = (href: string) =>
            Stream.runHead(
              router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.href === href)),
            )
          yield* router.firstScreen
          yield* ready("/a")
          const draw = (message: string, ...next: ReadonlyArray<Choice>) =>
            SubscriptionRef.update(scene, (before) => {
              const { screen, pending } = router.snapshot()
              const entries = memory.entries()
              const stageOf = (path: string): Stage => {
                const index = entries.indexOf(path)
                return Match.value({ path, index }).pipe(
                  Match.when({ path: screen.href }, () => "current" as const),
                  Match.when({ path: pending?.href }, () => "pending" as const),
                  Match.when({ index: -1 }, () => (pending || screen._tag === "Loading" ? "next" : "skipped")),
                  Match.orElse(() => (index < memory.index() ? "past" : "forward")),
                )
              }
              const pages = Object.fromEntries(
                letters.map((letter) => {
                  const stage = stageOf("/" + letter.toLowerCase())
                  const loading = stage === "current" && screen._tag === "Loading"
                  return [letter, { stage, label: loading ? labels.pending : labels[stage] }]
                }),
              ) as Scene["pages"] // One entry for each of `letters`.
              return {
                history: entries.map((path) => path.slice(1).toUpperCase()).join(" → "),
                pages,
                message,
                choices: next,
                step: before.choices.length > 0 ? before.step + 1 : before.step,
              }
            })
          yield* Queue.clear(choices)
          const loading = yield* Effect.forkChild(
            router.navigate("/b").pipe(Effect.catchTag("NavigationAborted", (error) => Effect.succeed(error))),
          )
          yield* Deferred.await(started)
          // An immediate navigation resolves at the loading screen, before its data arrives.
          if (policy === "immediate") yield* Fiber.join(loading)
          yield* draw(
            policy === "immediate"
              ? "B’s loading screen is visible. B is already in history."
              : "A stays on screen while B loads. B hasn’t entered history yet.",
            "now",
            "wait",
          )
          const interrupt = (yield* chosen(["now", "wait"] as const)) === "now"
          if (interrupt) yield* router.navigate("/c")
          yield* Deferred.succeed(release, undefined)
          if (policy === "when-ready") yield* Fiber.join(loading)
          if (!interrupt) {
            yield* ready("/b")
            yield* router.navigate("/c")
          }
          yield* ready("/c")
          yield* draw(
            !interrupt
              ? "B finished before C opened. All three pages entered history."
              : memory.entries().includes("/b")
                ? "C opened while B was loading. Back will return to B."
                : "C interrupted B. Only A and C entered history.",
            "back",
            "reset",
          )
          if ((yield* chosen(["back", "reset"] as const)) === "back") {
            yield* router.back
            yield* Stream.runHead(
              router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.href !== "/c")),
            )
            yield* draw(
              "Back returned to " + router.snapshot().screen.href.slice(1).toUpperCase() + ", the last page you saw.",
              "reset",
            )
            yield* chosen(["reset"] as const)
          }
        }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.none, Session.anonymous, Renderer.headless)))

      // Each run lasts until the reader picks another timing.
      const changed = (from: Commit) =>
        Stream.runHead(SubscriptionRef.changes(commit).pipe(Stream.filter((policy) => policy !== from)))
      const run = SubscriptionRef.get(commit).pipe(
        Effect.flatMap((policy) => Effect.raceFirst(changed(policy), play(policy))),
        Effect.forever,
        Effect.catchCause(() =>
          SubscriptionRef.update(scene, (before) => ({
            ...before,
            message: "The demo couldn’t start. Reload the page to try again.",
            choices: [],
          })),
        ),
        Effect.ensuring(SubscriptionRef.set(scene, opening)),
      )
      return HistoryDemo.of({ scene, commit, choose: (choice) => Queue.offer(choices, choice), run })
    }),
  )
}

/** Runs the demo while its panel is on the page. Refs run only in the browser. */
const runDemo = Page.ref<HTMLDivElement>()(() =>
  Effect.gen(function* () {
    const demo = yield* HistoryDemo
    yield* Effect.forkScoped(demo.run)
  }),
)

/** Moves focus to the first of the buttons that replaced the one the reader chose. */
const takeFocus = Page.ref<HTMLButtonElement, { readonly step: number }>()((button, { step }) =>
  Effect.sync(() => {
    const focused = document.activeElement
    if (step > 0 && (focused === null || focused === document.body)) button.focus({ preventScroll: true })
  }),
)

const choiceOrder: ReadonlyArray<Choice> = ["now", "wait", "back", "reset"]
const buttonLabels: Record<Choice, string> = {
  now: "Open C now",
  wait: "Wait for B, then open C",
  back: "Back",
  reset: "Try again",
}

export const NavigationDemo = Page.component(
  {
    name: "NavigationDemo",
    state: () => ({
      timing: RadioGroup.local({ id: "history-commit", name: "commit" }),
      buttons: {
        now: Button.local({ id: "history-now" }),
        wait: Button.local({ id: "history-wait" }),
        back: Button.local({ id: "history-back" }),
        reset: Button.local({ id: "history-reset" }),
      },
    }),
    uses: { demo: HistoryDemo },
    follows: ({ demo }) => ({ scene: demo.scene, commit: demo.commit }),
  },
  (_: {}, { demo }, ui, { scene, commit }) => {
    const { timing, buttons } = ui.state.value
    return ui.el(
      "div",
      { class: "runtime-panel navigation-demo", ref: runDemo() },
      ui.el(
        "div",
        { class: "demo-heading" },
        ui.el("span", { class: "icon", style: "--icon:url('/icons.svg#routes')", "aria-hidden": "true" }),
        "When does a click become history?",
        ui.el("code", {}, scene.history),
      ),
      timing.render(
        {
          value: commit,
          onValueChange: (value) =>
            value === "immediate" || value === "when-ready" ? SubscriptionRef.set(demo.commit, value) : Effect.void,
        },
        () =>
          RadioGroup.Group(
            ui,
            timing,
            { attrs: { class: "commit-policy enhanced", "aria-label": "Navigation timing" } },
            ...(
              [
                ["when-ready", "When ready"],
                ["immediate", "Immediate"],
              ] as const
            ).map(([value, label]) =>
              ui.el(
                "label",
                {},
                RadioGroup.Root(
                  ui,
                  timing,
                  { slotProps: { value }, attrs: { class: "commit-radio" } },
                  RadioGroup.Indicator(ui, timing, { slotProps: { value }, attrs: { class: "commit-dot" } }),
                ),
                label,
              ),
            ),
          ),
      ),
      ui.el(
        "div",
        { class: "history-map", "aria-hidden": "true" },
        ...letters.map((letter) =>
          ui.el(
            "div",
            { "data-page": letter, "data-state": scene.pages[letter].stage },
            ui.el("span", {}, letter),
            ui.el("small", {}, scene.pages[letter].label),
          ),
        ),
      ),
      ui.el("p", { role: "status" }, scene.message),
      ui.el(
        "div",
        { class: "demo-actions enhanced" },
        ...choiceOrder.map((choice) => {
          const button = buttons[choice]
          const first = scene.choices[0] === choice
          return button.render({}, () =>
            Button.Root(
              ui,
              button,
              {
                attrs: {
                  hidden: !scene.choices.includes(choice),
                  ref: first ? takeFocus({ step: scene.step }) : undefined,
                  on: { click: () => demo.choose(choice) },
                },
              },
              buttonLabels[choice],
            ),
          )
        }),
      ),
    )
  },
)
