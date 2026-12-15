import { Duration, Effect, FiberHandle, MutableRef, Option } from "effect"
import type { Scope } from "effect"
import type { NavigationId } from "../../core/Ids"
import type { AnyRoute } from "../../core/route/Route"
import type { Router } from "../../core/router/Router"
import type { ActionRun, ActionRunStatus, OriginPhase, RouterState } from "../../core/router/screen/State"
import { RouterState as RouterStateSchema } from "../../core/router/screen/State"
import { isElement } from "../../renderer/Nodes"

/**
 * What the outlet writes on the elements that started something, for their own CSS:
 * `data-navigation` on what started the navigation under way, and `aria-busy` with
 * `data-router-action` on what sent an action. Apart from the drawing: none of it
 * decides what is on screen.
 */

export interface Marks<Rt extends AnyRoute> {
  /** Marks what the state says is under way, and unmarks what no longer is. */
  readonly follow: (state: RouterState<Rt>) => void
  /** Takes every mark off: the outlet is unmounted. */
  readonly clear: () => void
}

/** How an element that sent an action says how it goes, by the run's status. */
const sayAction: { readonly [S in ActionRunStatus]: (source: Element) => void } = {
  pending: (source) => {
    source.setAttribute("aria-busy", "true")
    source.setAttribute("data-router-action", "pending")
  },
  error: (source) => {
    source.removeAttribute("aria-busy")
    source.setAttribute("data-router-action", "failed")
  },
  // Done: it says nothing, and what it said goes with the rest.
  done: () => undefined,
}

/** The runs that still have something to say, with the element that sent each. */
const speaking = (runs: ReadonlyArray<typeof ActionRun.Type>): ReadonlyArray<readonly [Element, ActionRunStatus]> =>
  runs.flatMap((run) =>
    Option.liftPredicate(run.source, isElement).pipe(
      Option.filter(() => run.status !== "done"),
      Option.map((source) => [source, run.status] as const),
      Option.toArray,
    ),
  )

export const make = <Rt extends AnyRoute>(
  router: Pick<Router<Rt>, "snapshot">,
  options: { readonly pendingAfter: Duration.Duration; readonly run: (effect: Effect.Effect<unknown>) => unknown },
): Effect.Effect<Marks<Rt>, never, Scope.Scope> =>
  Effect.gen(function* () {
    // The element that started the navigation under way says its phase, as
    // `data-navigation` ("pending", "committing", "failed"), for its own animation:
    // CSS reads it, and a view that needs more listens with `linkState`.
    const marked = MutableRef.make(Option.none<{ readonly element: Element; readonly id: NavigationId }>())
    // The wait before an element says "pending": a fiber of the outlet's scope, on the
    // app's clock (a `TestClock` in tests), and stopped with the outlet.
    const timer = yield* FiberHandle.make<void, never>()
    const later = yield* FiberHandle.runtime(timer)<never>()
    const waiting = MutableRef.make(false)
    const stopWaiting = () => {
      // Only a wait under way is stopped: most states come with none.
      if (!MutableRef.getAndSet(waiting, false)) return
      options.run(FiberHandle.clear(timer))
    }
    const unmark = () => {
      stopWaiting()
      const was = MutableRef.getAndSet(marked, Option.none())
      if (Option.isSome(was)) was.value.element.removeAttribute("data-navigation")
    }

    /** What an element says in each phase of the navigation it started. */
    const sayPhase: { readonly [P in OriginPhase]: (element: Element, id: NavigationId) => void } = {
      pending: (element, id) => {
        if (element.getAttribute("data-navigation") === "pending" || MutableRef.get(waiting)) return
        MutableRef.set(waiting, true)
        later(
          Effect.andThen(
            Effect.sleep(options.pendingAfter),
            Effect.sync(() => {
              MutableRef.set(waiting, false)
              const still =
                Option.exists(MutableRef.get(marked), (mark) => mark.id === id) &&
                router.snapshot().origin?.phase === "pending"
              if (still) element.setAttribute("data-navigation", "pending")
            }),
          ),
        )
      },
      // Only where it was seen pending: a navigation that was quick never says so.
      committing: (element) => {
        stopWaiting()
        if (element.getAttribute("data-navigation") === "pending") element.setAttribute("data-navigation", "committing")
      },
      failed: (element) => {
        stopWaiting()
        element.setAttribute("data-navigation", "failed")
      },
    }

    const markNavigation = (state: RouterState<Rt>) => {
      const started = Option.fromNullishOr(state.origin).pipe(
        Option.flatMap((origin) =>
          Option.map(Option.liftPredicate(origin.source, isElement), (element) => ({
            element,
            id: origin.id,
            phase: origin.phase,
          })),
        ),
      )
      if (Option.isNone(started)) {
        unmark()
        return
      }
      const { element, id, phase } = started.value
      // Another element, or another navigation of the same one: what was said goes.
      if (Option.exists(MutableRef.get(marked), (mark) => mark.element !== element || mark.id !== id)) unmark()
      MutableRef.update(
        marked,
        Option.orElseSome(() => ({ element, id })),
      )
      sayPhase[phase](element, id)
    }

    // What sent an action says how it goes, on itself: `aria-busy` while it runs, and
    // `data-router-action` ("pending", "failed") for the CSS. Gone once it is done.
    const busy = new Set<Element>()
    const markActions = (runs: ReadonlyArray<typeof ActionRun.Type>) => {
      const now = new Map(speaking(runs))
      for (const [source, status] of now) sayAction[status](source)
      for (const element of [...busy].filter((spoke) => !now.has(spoke))) {
        element.removeAttribute("aria-busy")
        element.removeAttribute("data-router-action")
      }
      busy.clear()
      for (const element of now.keys()) busy.add(element)
    }

    /** The state as the router's schema has it: a run of any route. */
    const runsOf = (state: RouterState<Rt>): (typeof RouterStateSchema.Type)["runs"] => state.runs

    return {
      follow: (state) => {
        markNavigation(state)
        markActions(runsOf(state))
      },
      clear: () => {
        unmark()
        markActions([])
      },
    }
  })
