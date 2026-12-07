import { Context, Effect, Layer, Schema } from "effect"
import type { ViewUnavailable } from "./errors"
import { RouteId } from "./Ids"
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
export const Cause = Schema.Literals(["first", "navigation", "arrived"])
export type Cause = typeof Cause.Type

/** What a change of screen is, besides the screens: why, and whether the browser
 * drew it already. */
export const ChangeInfo = Schema.Struct({
  cause: Cause,
  /** The browser drew a transition for it already (a swipe back). */
  drawnByBrowser: Schema.Boolean,
  /** What started the navigation, as the navigation layer has it (the element, on
   * the web): what a renderer can carry into the new screen. Null when nothing did.
   * Opaque: the core never looks into it. */
  source: Schema.Unknown,
})
export type ChangeInfo = typeof ChangeInfo.Type

/** A change of screen: its info, and the screens it goes from and to, as the
 * router's schema has them (a renderer of any routes reads their ids and tags). */
export interface Change extends ChangeInfo {
  readonly from: typeof Screen.Type
  readonly to: typeof Screen.Type
}

/** The state the page of a screen about to be drawn is in. */
export const TargetState = Schema.Literals(["ready", "loading", "error"])
export type TargetState = typeof TargetState.Type

/** What a screen about to be drawn needs: its routes, the layouts outermost first and
 * the page last, and the state the page is drawn in. */
export const Target = Schema.Struct({
  routeIds: Schema.Array(RouteId),
  state: TargetState,
})
export type Target = typeof Target.Type

/**
 * The port, as an Effect service: a reference whose default publishes at once and
 * does nothing else, what a router with nothing drawing it (a test, a server) needs.
 * A renderer provides its own. The reference declares what a renderer does (Effects
 * from the router's changes, so a schema describes none of it), and `RendererShape`
 * is derived from it.
 */
export const Renderer = Context.Reference<{
  readonly show: (change: Change, apply: Effect.Effect<void>) => Effect.Effect<void>
  /**
   * Gets ready to draw a screen (loads the code of its views, say) before it is
   * committed. The router runs it beside the data of a navigation, and the commit
   * waits for both: a `when-ready` navigation that cannot have it fails at its origin
   * with `ViewUnavailable`, and the URL does not move. What cannot wait (Back, a
   * reload, an `immediate` commit) takes the screen as a `Failed` one with that
   * error when its page's view cannot be had, and is drawn without a layout's that
   * cannot. A `Ready` screen has its views. Left out, there is nothing to get ready.
   */
  readonly prepare?: (target: Target) => Effect.Effect<void, ViewUnavailable>
}>("effect-router/Renderer", { defaultValue: () => ({ show: (_, apply) => apply }) })

/** What a renderer does: the reference's own shape, derived from it. */
export type RendererShape = typeof Renderer.Service

/** The default: publishes at once and does nothing else. */
export const immediate: RendererShape = { show: (_, apply) => apply }

export const layer = (renderer: RendererShape): Layer.Layer<never> => Layer.succeed(Renderer, renderer)
