import { Match, Option, Schema } from "effect"
import { Base64Url } from "effect/encoding"

/**
 * How a screen enters and leaves, as View Transition types. Each motion is a
 * type name and the CSS that animates the root under that type; the router
 * passes the names to `document.startViewTransition({ types })` and writes the
 * CSS into the document the first time a motion is used (`web/MotionSheet`).
 *
 * `enter` animates the new screen (`::view-transition-new(root)`) and `exit` the
 * old one (`::view-transition-old(root)`). Going from A to B uses A's exit and
 * B's enter together.
 *
 * @since 0.1.0
 * @category Pages
 */
export const MotionSchema = /*#__PURE__*/ Schema.TaggedStruct("Motion", {
  /** The View Transition type. */
  name: Schema.String,
  /** What animates it; empty for a type whose CSS the app writes. */
  css: Schema.String,
})
export type Motion = typeof MotionSchema.Type

/** A motion, or the name of a View Transition type the app animates itself.
 *
 * @since 0.1.0
 * @category Pages
 */
export const MotionInput = /*#__PURE__*/ Schema.Union([MotionSchema, Schema.String])
export type MotionInput = typeof MotionInput.Type

/** How long a motion takes, in milliseconds, and its easing.
 *
 * @since 0.1.0
 * @category Pages
 */
export const Timing = /*#__PURE__*/ Schema.Struct({
  duration: /*#__PURE__*/ Schema.optional(Schema.Number),
  easing: /*#__PURE__*/ Schema.optional(Schema.String),
})
export type Timing = typeof Timing.Type

const STANDARD = "cubic-bezier(0.2, 0, 0, 1)"
const DISTANCE = "2.5rem"

function make(
  name: string,
  part: "old" | "new",
  keyframes: string,
  { duration = 240, easing = STANDARD }: Timing,
  distance = DISTANCE,
) {
  // Preserve the default type names. Custom CSS values need a distinct, CSS-safe identifier.
  const variant =
    easing === STANDARD && distance === DISTANCE ? "" : `-${Base64Url.encode(JSON.stringify([easing, distance]))}`
  const id = `${name}-${duration}${variant}`
  return {
    _tag: "Motion",
    name: id,
    // Between two pages of one layout the router names the layout's outlet
    // router-outlet and marks the root data-router-scope="outlet": the motion then
    // moves the outlet alone, and the layout around it stands still.
    css:
      `@keyframes er-${id} { ${keyframes} }\n` +
      `html:not([data-router-scope="outlet"]):active-view-transition-type(${id})::view-transition-${part}(root), ` +
      `html[data-router-scope="outlet"]:active-view-transition-type(${id})::view-transition-${part}(router-outlet) ` +
      `{ animation: ${duration}ms ${easing} both er-${id}; }`,
  } satisfies Motion
}

/** Where a slide comes from or goes to.
 *
 * @since 0.1.0
 * @category Pages
 */
export const Side = /*#__PURE__*/ Schema.Literals(["start", "end", "bottom"])
export type Side = typeof Side.Type
/** How far, and along which axis, each side is from the screen's place. */
const offsets: { readonly [S in Side]: (distance: string) => string } = {
  start: (distance) => `translateX(-${distance})`,
  end: (distance) => `translateX(${distance})`,
  bottom: (distance) => `translateY(${distance})`,
}
const offset = (side: Side, distance: string) => offsets[side](distance)

// Reading a string transition must not pull every CSS generator into the client.
const named = (name: string): Motion => ({ _tag: "Motion", name, css: "" })

/** The router's motions, for a page's `transitions` (`enter`, `exit`): fades and
 * slides, each 240 ms on a standard easing unless its `Timing` says otherwise, and
 * `named` for a View Transition type the app animates itself.
 *
 * @since 0.1.0
 * @category Pages
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Route, Router } from "@adeptus/core"
 * import { Motion, Page, WebRouter } from "@adeptus/core/web"
 *
 * const home = Route.define({ id: "home", load: { success: Schema.String, run: () => Effect.succeed("Home") } })
 * class AppRouter extends Router.Service<AppRouter>()("app/Router", Route.tree([{ path: "/", route: home }])) {}
 *
 * export const app = WebRouter.define({
 *   router: AppRouter,
 *   pages: {
 *     home: {
 *       views: { ready: Page.template(home, (page, ui) => ui.el("h1", {}, page.data)) },
 *       transitions: { enter: Motion.slideIn({ from: "bottom", duration: 200 }), exit: Motion.fadeOut() },
 *     },
 *   },
 * })
 * ```
 */
export const Motion = {
  /** The new screen fades in.
   *
   * @since 0.1.0
   * @category Pages
   */
  fadeIn: (timing: Timing = {}) => make("fade-in", "new", "from { opacity: 0 }", timing),
  /** The old screen fades out.
   *
   * @since 0.1.0
   * @category Pages
   */
  fadeOut: (timing: Timing = {}) => make("fade-out", "old", "to { opacity: 0 }", timing),
  /** The new screen fades in as it slides from a side (`end` by default) over a
   * `distance` (`2.5rem` by default).
   *
   * @since 0.1.0
   * @category Pages
   */
  slideIn: ({ from = "end", distance = DISTANCE, ...timing }: Timing & { from?: Side; distance?: string } = {}) =>
    make(`slide-in-${from}`, "new", `from { opacity: 0; transform: ${offset(from, distance)} }`, timing, distance),
  /** The old screen fades out as it slides to a side (`end` by default) over a
   * `distance` (`2.5rem` by default).
   *
   * @since 0.1.0
   * @category Pages
   */
  slideOut: ({ to = "end", distance = DISTANCE, ...timing }: Timing & { to?: Side; distance?: string } = {}) =>
    make(`slide-out-${to}`, "old", `to { opacity: 0; transform: ${offset(to, distance)} }`, timing, distance),
  /** A type name whose CSS the app writes itself.
   *
   * @since 0.1.0
   * @category Pages
   */
  named,
}

/** A motion as it was given: a name alone is a type the app animates itself. */
const asMotion: (input: MotionInput) => Motion = /*#__PURE__*/ Match.type<MotionInput>().pipe(
  /*#__PURE__*/ Match.when(Match.string, named),
  /*#__PURE__*/ Match.orElse((motion) => motion),
)

/** The motion an app gave, if it gave one: the one place its `undefined` is read. */
export const motionOf = (input: MotionInput | undefined): Option.Option<Motion> =>
  Option.map(Option.fromNullishOr(input), asMotion)
