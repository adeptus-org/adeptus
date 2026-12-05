import { Context, Effect, Layer } from "effect"
import type { ViewUnavailable } from "./errors"
import type { AnyRoute } from "./Route"
import type { Screen } from "./Router"

/**
 * What the router asks of whatever draws its screens: the one place where the core
 * meets a renderer.
 *
 * The router decides each navigation and loads its data before the URL moves (in the
 * Navigation API's `precommitHandler`). Once it has moved, the screen is drawn in the
 * navigation's `handler`, and that is where the router calls `show`: the renderer may
 * wrap the change in a view transition, and resolves once the new screen is in the
 * document. The browser restores the scroll and the focus after the handler settles,
 * so it finds the page drawn.
 *
 * `apply` publishes the next state. A renderer that follows the router's state draws
 * as it is published; one that draws in a pass of its own resolves `show` once that
 * pass is done. No renderer touches the history: that is the router's alone.
 */

/** Why a screen is shown. `first`: the document's first screen, which nobody moved
 * the focus to. `navigation`: a navigation committed. `arrived`: the data of an
 * `immediate` commit came, and replaces its loading screen in place. */
export type Cause = "first" | "navigation" | "arrived"

export interface Change {
  readonly cause: Cause
  readonly from: Screen<AnyRoute>
  readonly to: Screen<AnyRoute>
  /** The browser drew a transition for it already (a swipe back). */
  readonly drawnByBrowser: boolean
  /** What started the navigation, as the navigation layer has it (the element, on
   * the web): what a renderer can carry into the new screen. Null when nothing did. */
  readonly source: unknown
}

/** What a screen about to be drawn needs: its routes, the layouts outermost first and
 * the page last, and the state the page is drawn in. */
export interface Target {
  readonly routeIds: ReadonlyArray<string>
  readonly state: "ready" | "loading" | "error"
}

export interface RendererShape {
  readonly show: (change: Change, apply: Effect.Effect<void>) => Effect.Effect<void>
  /**
   * Gets ready to draw a screen (loads the code of its views, say) before it is
   * committed. The router runs it beside the data of a navigation, and the commit
   * waits for both: a `when-ready` navigation that cannot have it fails at its origin
   * with `ViewUnavailable`, and the URL does not move. What cannot wait (Back, a
   * reload, an `immediate` commit) is drawn anyway, and the renderer draws what it
   * has. Left out, there is nothing to get ready.
   */
  readonly prepare?: (target: Target) => Effect.Effect<void, ViewUnavailable>
}

/** Publishes at once and does nothing else: what a router with nothing drawing it
 * (a test, a server) needs. A renderer provides its own. */
export const immediate: RendererShape = { show: (_, apply) => apply }

export const Renderer = Context.Reference<RendererShape>("effect-router/Renderer", { defaultValue: () => immediate })

export const layer = (renderer: RendererShape): Layer.Layer<never> => Layer.succeed(Renderer, renderer)
