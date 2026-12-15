/**
 * The web's renderer (the core's `Renderer` port): each screen drawn in a View
 * Transition with the motions of the routes it leaves and reaches, and the focus moved
 * to the new page.
 *
 * @since 0.1.0
 * @category Views
 */

import {
  Array as Arr,
  Boolean as Bool,
  Clock,
  Effect,
  FiberSet,
  Layer,
  Match,
  MutableRef,
  Option,
  Schema,
} from "effect"
import * as Renderer from "../core/Renderer"
import { RenderPhaseHook } from "../core/journal/Writer"
import { detached } from "../core/effect/services"
import type { AnyRoute } from "../core/route/Route"
import { layoutsOf } from "../core/router/screen/State"
import type { Screen } from "../core/router/screen/State"
import { DrawingNavigation } from "../navigation/DrawingNavigation"
import type { Drawing } from "../navigation/DrawingNavigation"
import { Dom } from "../dom/Dom"
import { isElement } from "../renderer/Nodes"
import { install } from "./MotionSheet"
import type { Motion } from "../screen/page/Motion"
import { motionsAt } from "../screen/view/ViewRegistry"
import type { Views } from "../dom/DomView"

/** What the transitions do once a screen is drawn: where the focus goes.
 *
 * @since 0.1.0
 * @category Views
 */
export interface TransitionOptions {
  /** What takes the focus once a screen is drawn. Defaults to the first element
   * marked `data-router-focus`, else the element the screens are drawn in. Not run for the first screen, nor when the reader put
   * the focus on something that stays while the screen loaded (a field of a layout). */
  readonly focus?: (() => HTMLElement | null) | undefined
}

/** The piece of what was pressed that travels into the new screen. */
interface Flight {
  readonly element: HTMLElement
  readonly name: string
}

/** The piece of what was pressed that travels into the new screen: the element
 * marked `data-router-flight` with the name it travels as, on the link or in it. */
const flightOf = (source: unknown): Option.Option<Flight> =>
  Option.liftPredicate(source, isElement).pipe(
    Option.flatMapNullishOr(
      (pressed) =>
        pressed.closest<HTMLElement>("[data-router-flight]") ??
        pressed.querySelector<HTMLElement>("[data-router-flight]"),
    ),
    Option.flatMap((element) =>
      Option.map(
        Option.liftPredicate(element.dataset.routerFlight ?? "", (name) => name !== ""),
        (name) => ({ element, name }),
      ),
    ),
  )

/** Whether both screens are under the same outermost layout: it then stands still,
 * and only its outlet moves. */
const sharesLayout = (from: typeof Screen.Type, to: typeof Screen.Type): boolean =>
  Option.exists(
    Option.all([Arr.head(layoutsOf(from)), Arr.head(layoutsOf(to))]),
    ([a, b]) => a.routeId === b.routeId && a.key === b.key,
  )

/** Whether the document can move a screen now. Read each time a screen is shown: a
 * tab is hidden and a preference for less motion changes while the app runs. */
const canMove = (document: Document): boolean =>
  "startViewTransition" in document &&
  !document.hidden &&
  document.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches !== true

/** What moves: the outlet alone under a layout that stays, or the whole root.
 *
 * @since 0.1.0
 * @category Views
 */
export const MovementScope = /*#__PURE__*/ Schema.Literals(["outlet", "root"])
export type MovementScope = typeof MovementScope.Type

/** A screen that moves in: the motions it comes and goes with, and what travels (an
 * element of the document, which no schema describes). */
interface Movement {
  readonly motions: ReadonlyArray<Motion>
  readonly flight: Option.Option<Flight>
  readonly scope: MovementScope
}

/**
 * The web's renderer: each screen the router shows is drawn in a View Transition,
 * with the exit motion of the route it leaves and the enter motion of the one it
 * reaches, and the focus then goes to the page. A piece of the link that was pressed,
 * marked `data-router-flight="name"`, travels to the element of the new screen whose
 * `view-transition-name` is that name. The drawing itself is the outlet's,
 * which follows the router's state as it is published.
 *
 * It runs in the document of `Dom`, the one the outlet draws in.
 *
 * @since 0.1.0
 * @category Views
 */
export const make = <Rt extends AnyRoute>(
  views: Views<Rt>,
  options: TransitionOptions,
  root: Option.Option<HTMLElement>,
) =>
  Effect.gen(function* () {
    const { document } = yield* Dom
    // A view transition's update is a callback of the document's: it runs the
    // publishing in this scope, and ends with it.
    const promise = yield* detached(FiberSet.makeRuntimePromise<never>())
    // The latest transition started: only its end takes the scope off the document. One
    // the browser skipped for a newer one ends after the newer one set its own.
    const latest = MutableRef.make(0)
    const focusTarget = options.focus ?? (() => document.querySelector<HTMLElement>("[data-router-focus]"))
    /** Where the focus goes when the page marks nowhere: the element the screens are
     * drawn in, made focusable for it, so the focus is never left on nothing. */
    const outlet = () =>
      Option.map(root, (element) => {
        if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1")
        return element
      })
    const focus = () => {
      const target = Option.orElse(Option.fromNullishOr(focusTarget()), outlet)
      if (Option.isSome(target)) target.value.focus({ preventScroll: true })
    }
    /** The loading view went, and the focus it held with it: it moves to the page.
     * A focus the reader put elsewhere meanwhile stays. */
    const focusIfLost = () => {
      if (document.activeElement === null || document.activeElement === document.body) focus()
    }
    /** A navigation drew another screen: the focus moves to the page, unless the reader
     * put it meanwhile on something that stays (a field of a layout, typed in while the
     * page loaded). What started the navigation (the link pressed) does not keep it, nor
     * what went with the screen before. */
    const focusUnlessPlaced = (source: Option.Option<Element>) => {
      const active = document.activeElement
      // The element the screens are drawn in holds it only as the screen before's.
      const placed =
        active !== null &&
        active !== document.body &&
        !Option.exists(root, (outlet) => outlet === active) &&
        !Option.exists(source, (started) => started === active || started.contains(active))
      if (!placed) focus()
    }
    /** Where the focus goes once a screen is shown, by why it was shown: nobody moved
     * the focus to the document's first screen. */
    const focusAfter = (cause: Renderer.Cause, drawing: Option.Option<Drawing>): void =>
      Match.value(cause).pipe(
        Match.when("first", () => undefined),
        Match.when("navigation", () => focusUnlessPlaced(Option.flatMapNullishOr(drawing, ({ source }) => source))),
        Match.when("arrived", focusIfLost),
        Match.exhaustive,
      )

    /** How a screen moves in, if it does: only a navigation the browser did not draw
     * itself, to another address, with a motion or something that travels, in a
     * document that can move it now. */
    const movementOf = (change: Renderer.Change, drawing: Option.Option<Drawing>): Option.Option<Movement> => {
      // A screen of no route (an address none matches) has no views, so no motion.
      const drawnAs = (screen: Renderer.Change["from"]) =>
        Option.flatMap(Option.fromNullishOr(screen.routeId), (id) => motionsAt(views, id))
      const motions = Arr.getSomes([
        Option.flatMap(drawnAs(change.from), (drawn) => drawn.exit),
        Option.flatMap(drawnAs(change.to), (drawn) => drawn.enter),
      ])
      const flight = Option.flatMap(drawing, ({ source }) => flightOf(source))
      const scope = Bool.match(sharesLayout(change.from, change.to), {
        onTrue: (): MovementScope => "outlet",
        onFalse: (): MovementScope => "root",
      })
      return Option.liftPredicate(
        { motions, flight, scope },
        () =>
          change.cause === "navigation" &&
          !Option.exists(drawing, ({ drawnByBrowser }) => drawnByBrowser) &&
          (motions.length > 0 || Option.isSome(flight)) &&
          canMove(document) &&
          change.to.href !== change.from.href,
      )
    }

    const move = ({ flight, motions, scope }: Movement, apply: Effect.Effect<void>) =>
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis
        for (const motion of motions) install(document, motion)
        // A layout that stays: only the page inside it moves (its outlet carries the
        // name router-outlet, which the motions animate); the layout stands still.
        const root = document.documentElement
        const mine = MutableRef.incrementAndGet(latest)
        root.dataset.routerScope = scope
        // What was pressed travels into the new screen: it carries its name in the
        // old picture, and the new screen gives the same name to where it lands.
        if (Option.isSome(flight)) flight.value.element.style.viewTransitionName = flight.value.name
        const transition = document.startViewTransition({
          types: motions.map((motion) => motion.name),
          update: () => {
            // Left in the new screen (inside a layout that stays), it would carry
            // the name twice, and the browser would skip the transition.
            if (Option.isSome(flight)) flight.value.element.style.viewTransitionName = ""
            return promise(apply)
          },
        })
        transition.ready.catch(() => undefined)
        transition.finished
          .catch(() => undefined)
          .finally(() => {
            if (MutableRef.get(latest) === mine) delete root.dataset.routerScope
          })
        yield* Effect.promise(() => transition.updateCallbackDone)
        const now = yield* Clock.currentTimeMillis
        const recordPhase = yield* RenderPhaseHook
        yield* recordPhase("view-transition", scope, Math.max(0, now - started))
      })

    const show = Effect.fn("Transitions.show")(function* (change: Renderer.Change, apply: Effect.Effect<void>) {
      // What the browser's history says of the navigation behind it, if one is.
      const drawing = yield* DrawingNavigation
      // The same screen updated in place (only its query changed): nothing comes or
      // goes, and the focus stays where the reader has it.
      yield* Bool.match(change.from.screenId === change.to.screenId, {
        onTrue: () => apply,
        onFalse: () =>
          Effect.andThen(
            Option.match(movementOf(change, drawing), {
              onNone: () => apply,
              onSome: (movement) => move(movement, apply),
            }),
            Effect.sync(() => focusAfter(change.cause, drawing)),
          ),
      })
    })

    // A screen's lazy views load before it is committed.
    return { show, prepare: views.prepare } satisfies Renderer.RendererShape
  })

/** `make` as the Layer of the Renderer port.
 *
 * @since 0.1.0
 * @category Views
 */
export const layer = <Rt extends AnyRoute>(views: Views<Rt>, options: TransitionOptions = {}) =>
  Layer.effect(Renderer.Renderer, make(views, options, Option.none()))
