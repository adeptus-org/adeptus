/**
 * The Renderer port: what draws the router's screens, as a service the router asks
 * for. `headless` is a router nothing draws; `layer` gives a renderer of one's own.
 *
 * @since 0.1.0
 * @category Ports
 */

import { Context, Effect, Layer, Schema } from "effect"
import type { ViewUnavailable } from "./errors"
import { RouteId } from "./Ids"
import type { Screen } from "./router/screen/State"

/**
 * What the router asks of whatever draws its screens: the one place where the core
 * meets a renderer.
 *
 * The router decides each navigation and loads its data before the URL moves. Once
 * it has moved, the router calls `show` with the change, and the renderer draws the
 * new screen however it draws (on the web, in a view transition: see
 * `web/Transitions`). `show` resolves once the new screen is drawn, so the history
 * finds it there when the navigation ends.
 *
 * `apply` publishes the next state. A renderer that follows the router's state draws
 * as it is published; one that draws in a pass of its own resolves `show` once that
 * pass is done. No renderer touches the history: that is the router's alone.
 */

/** Why a screen is shown. `first`: the first screen the router draws, which nothing
 * moved to. `navigation`: a navigation committed. `arrived`: the data of an
 * `immediate` commit came, and replaces its loading screen in place.
 *
 * @since 0.1.0
 * @category Ports
 */
export const Cause = /*#__PURE__*/ Schema.Literals(["first", "navigation", "arrived"])
export type Cause = typeof Cause.Type

/** What a change of screen is, besides the screens: why. What a platform knows of
 * the navigation behind it (on the web, what was pressed) its renderer reads from
 * the platform's own services, never from the core.
 *
 * @since 0.1.0
 * @category Ports
 */
export const ChangeInfo = /*#__PURE__*/ Schema.Struct({
  cause: Cause,
})
export type ChangeInfo = typeof ChangeInfo.Type

/** A change of screen: its info, and the screens it goes from and to, as the
 * router's schema has them (a renderer of any routes reads their ids and tags).
 *
 * @since 0.1.0
 * @category Ports
 */
export interface Change extends ChangeInfo {
  readonly from: typeof Screen.Type
  readonly to: typeof Screen.Type
}

/** The state the page of a screen about to be drawn is in.
 *
 * @since 0.1.0
 * @category Ports
 */
export const TargetState = /*#__PURE__*/ Schema.Literals(["ready", "loading", "error"])
export type TargetState = typeof TargetState.Type

/** What a screen about to be drawn needs: its routes, the layouts outermost first and
 * the page last, and the state the page is drawn in.
 *
 * @since 0.1.0
 * @category Ports
 */
export const Target = /*#__PURE__*/ Schema.Struct({
  routeIds: /*#__PURE__*/ Schema.Array(RouteId),
  state: TargetState,
})
export type Target = typeof Target.Type

/**
 * The port, as an Effect service the router asks for in its requirements: what draws
 * its screens says so in the graph, and a router with nothing drawing it provides
 * `headless`. The service declares what a renderer does (Effects from the router's
 * changes, so a schema describes none of it), and `RendererShape` is derived from it.
 *
 * @since 0.1.0
 * @category Ports
 */
export class Renderer
  extends /*#__PURE__*/ Context.Service<
    Renderer,
    {
      readonly show: (change: Change, apply: Effect.Effect<void>) => Effect.Effect<void>
      /**
       * Gets ready to draw a screen (loads the code of its views, say) before it is
       * committed. The router runs it beside the data of a navigation, and the commit
       * waits for both: a `when-ready` navigation that cannot have it fails at its origin
       * with `ViewUnavailable`, and the URL does not move. What cannot wait (Back, a
       * reload, an `immediate` commit) takes the screen as a `Failed` one with that
       * error when its page's view cannot be had, and is drawn without a layout's that
       * cannot. A `Ready` screen has its views. A renderer with nothing to get ready
       * succeeds at once.
       */
      readonly prepare: (target: Target) => Effect.Effect<void, ViewUnavailable>
    }
  >()("adeptus/Renderer") {}

/** What a renderer does: the service's own shape, derived from its tag.
 *
 * @since 0.1.0
 * @category Ports
 */
export type RendererShape = Renderer["Service"]

/** What nothing draws: publishes at once, has nothing to get ready, and does nothing
 * else. What a router with no document needs (a test, a process, a server's render
 * before it draws).
 *
 * @since 0.1.0
 * @category Ports
 */
export const immediate: RendererShape = { show: (_, apply) => apply, prepare: () => Effect.void }

/** The renderer given, as the router's.
 *
 * @since 0.1.0
 * @category Ports
 */
export const layer = (renderer: RendererShape): Layer.Layer<Renderer> => Layer.succeed(Renderer, renderer)

/** `immediate`, as the router's renderer: a router nothing draws.
 *
 * @since 0.1.0
 * @category Ports
 */
export const headless: Layer.Layer<Renderer> = layer(immediate)
