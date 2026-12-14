import { Match, Option, Schema } from "effect"

/**
 * How a screen enters and leaves, as View Transition types. Each motion is a
 * type name and the CSS that animates the root under that type; the router
 * passes the names to `document.startViewTransition({ types })` and writes the
 * CSS into the document the first time a motion is used (`web/MotionSheet`).
 *
 * `enter` animates the new screen (`::view-transition-new(root)`) and `exit` the
 * old one (`::view-transition-old(root)`). Going from A to B uses A's exit and
 * B's enter together.
 */
export const MotionSchema = /*#__PURE__*/ Schema.TaggedStruct("Motion", {
  /** The View Transition type. */
  name: Schema.String,
  /** What animates it; empty for a type whose CSS the app writes. */
  css: Schema.String,
})
export type Motion = typeof MotionSchema.Type

/** A motion, or the name of a View Transition type the app animates itself. */
export const MotionInput = /*#__PURE__*/ Schema.Union([MotionSchema, Schema.String])
export type MotionInput = typeof MotionInput.Type

/** How long a motion takes, in milliseconds, and its easing. */
export const Timing = /*#__PURE__*/ Schema.Struct({
  duration: /*#__PURE__*/ Schema.optional(Schema.Number),
  easing: /*#__PURE__*/ Schema.optional(Schema.String),
})
export type Timing = typeof Timing.Type

const STANDARD = "cubic-bezier(0.2, 0, 0, 1)"

function make(name: string, part: "old" | "new", keyframes: string, { duration = 240, easing = STANDARD }: Timing) {
  const id = `${name}-${duration}`
  return {
    _tag: "Motion",
    name: id,
    // Between two pages of one layout the router names the layout's outlet
    // router-outlet and marks the root data-router-scope="outlet": the motion then
    // moves the outlet alone, and the layout around it stands still.
    css: `@keyframes er-${id} { ${keyframes} }\n` +
      `html:not([data-router-scope="outlet"]):active-view-transition-type(${id})::view-transition-${part}(root), ` +
      `html[data-router-scope="outlet"]:active-view-transition-type(${id})::view-transition-${part}(router-outlet) ` +
      `{ animation: ${duration}ms ${easing} both er-${id}; }`,
  } satisfies Motion
}

/** Where a slide comes from or goes to. */
export const Side = /*#__PURE__*/ Schema.Literals(["start", "end", "bottom"])
export type Side = typeof Side.Type
/** How far, and along which axis, each side is from the screen's place. */
const offsets: { readonly [S in Side]: (distance: string) => string } = {
  start: (distance) => `translateX(-${distance})`,
  end: (distance) => `translateX(${distance})`,
  bottom: (distance) => `translateY(${distance})`,
}
const offset = (side: Side, distance: string) => offsets[side](distance)

export const Motion = {
  fadeIn: (timing: Timing = {}) => make("fade-in", "new", "from { opacity: 0 }", timing),
  fadeOut: (timing: Timing = {}) => make("fade-out", "old", "to { opacity: 0 }", timing),
  slideIn: ({ from = "end", distance = "2.5rem", ...timing }: Timing & { from?: Side; distance?: string } = {}) =>
    make(`slide-in-${from}`, "new", `from { opacity: 0; transform: ${offset(from, distance)} }`, timing),
  slideOut: ({ to = "end", distance = "2.5rem", ...timing }: Timing & { to?: Side; distance?: string } = {}) =>
    make(`slide-out-${to}`, "old", `to { opacity: 0; transform: ${offset(to, distance)} }`, timing),
  /** A type name whose CSS the app writes itself. */
  named: (name: string): Motion => ({ _tag: "Motion", name, css: "" }),
}

/** A motion as it was given: a name alone is a type the app animates itself. */
const asMotion: (input: MotionInput) => Motion = /*#__PURE__*/ Match.type<MotionInput>().pipe(
  /*#__PURE__*/ Match.when(Match.string, (name) => Motion.named(name)),
  /*#__PURE__*/ Match.orElse((motion) => motion),
)

/** The motion an app gave, if it gave one: the one place its `undefined` is read. */
export const motionOf = (input: MotionInput | undefined): Option.Option<Motion> =>
  Option.map(Option.fromNullishOr(input), asMotion)
