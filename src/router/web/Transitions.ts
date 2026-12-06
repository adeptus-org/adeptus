import { Effect, FiberSet, Layer } from "effect"
import * as Renderer from "../core/Renderer"
import { detached } from "../core/services"
import type { AnyRoute } from "../core/Route"
import type { LayoutScreen, Screen } from "../core/Router"
import { install } from "./Motion"
import type { Views } from "./View"

export interface TransitionOptions {
  /** What takes the focus once a screen is drawn. Defaults to the first element
   * marked `data-router-focus`. Not run for the first screen. */
  readonly focus?: () => HTMLElement | null
}

/** The piece of what was pressed that travels into the new screen: the element
 * marked `data-router-flight` with the name it travels as, on the link or in it. */
const flightOf = (source: unknown): { readonly element: HTMLElement; readonly name: string } | null => {
  if (!(source instanceof Element)) return null
  const element = source.closest<HTMLElement>("[data-router-flight]") ??
    source.querySelector<HTMLElement>("[data-router-flight]")
  const name = element?.dataset.routerFlight
  return element && name ? { element, name } : null
}

const layoutsOf = (screen: typeof Screen.Type): ReadonlyArray<LayoutScreen> =>
  screen._tag === "Ready" || screen._tag === "Failed" ? screen.layouts : []

const sharesLayout = (from: typeof Screen.Type, to: typeof Screen.Type) => {
  const a = layoutsOf(from)[0]
  const b = layoutsOf(to)[0]
  return a !== undefined && b !== undefined && a.routeId === b.routeId && a.key === b.key
}

/**
 * The web's renderer: each screen the router shows is drawn in a View Transition,
 * with the exit motion of the route it leaves and the enter motion of the one it
 * reaches, and the focus then goes to the page. A piece of the link that was pressed,
 * marked `data-router-flight="name"`, travels to the element of the new screen whose
 * `view-transition-name` is that name. The drawing itself is the outlet's,
 * which follows the router's state as it is published.
 */
export const make = <Rt extends AnyRoute>(views: Views<Rt>, options: TransitionOptions = {}) =>
    Effect.gen(function*() {
      // A view transition's update is a callback of the document's: it runs the
      // publishing in this scope, and ends with it.
      const promise = yield* detached(FiberSet.makeRuntimePromise<never>())
      const focusTarget = options.focus ??
        (() => typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-router-focus]"))
      const focus = () => focusTarget()?.focus({ preventScroll: true })

      const show = Effect.fn("Transitions.show")(function*(change: Renderer.Change, apply: Effect.Effect<void>) {
          const { cause, from, to } = change
          // The same screen updated in place (only its query changed): nothing comes or
          // goes, and the focus stays where the reader has it.
          if (from.screenId === to.screenId) return yield* apply
          if (cause === "arrived") {
            // The loading view goes, and the focus it held with it: it moves to the page.
            yield* apply
            if (document.activeElement === null || document.activeElement === document.body) focus()
            return
          }
          const motions = [views.of(from.routeId)?.exit, views.of(to.routeId)?.enter]
            .filter((motion) => motion !== undefined)
          const flight = flightOf(change.source)
          const canTransition = cause === "navigation" && !change.drawnByBrowser && (motions.length > 0 || flight !== null) &&
            typeof document.startViewTransition === "function" &&
            !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches &&
            to.href !== from.href
          if (canTransition) {
            motions.forEach(install)
            // A layout that stays: only the page inside it moves (its outlet carries the
            // name router-outlet, which the motions animate); the layout stands still.
            const root = document.documentElement
            root.dataset.routerScope = sharesLayout(from, to) ? "outlet" : "root"
            // What was pressed travels into the new screen: it carries its name in the
            // old picture, and the new screen gives the same name to where it lands.
            if (flight) flight.element.style.viewTransitionName = flight.name
            const transition = document.startViewTransition({
              types: motions.map((motion) => motion.name),
              update: () => {
                // Left in the new screen (inside a layout that stays), it would carry
                // the name twice, and the browser would skip the transition.
                if (flight) flight.element.style.viewTransitionName = ""
                return promise(apply)
              },
            })
            transition.ready.catch(() => undefined)
            transition.finished.catch(() => undefined).finally(() => {
              delete root.dataset.routerScope
            })
            yield* Effect.promise(() => transition.updateCallbackDone)
          } else {
            yield* apply
          }
          if (cause === "navigation") focus()
        })

      // A screen's lazy views load before it is committed.
      return { show, prepare: views.prepare } satisfies Renderer.RendererShape
    })

/** `make` as the Layer of the Renderer port. */
export const layer = <Rt extends AnyRoute>(views: Views<Rt>, options: TransitionOptions = {}) =>
  Layer.effect(Renderer.Renderer, make(views, options))
