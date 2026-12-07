import { Match, Option, Schema } from "effect"

/**
 * How a screen enters and leaves, as View Transition types. Each motion is a
 * type name and the CSS that animates the root under that type; the router
 * passes the names to `document.startViewTransition({ types })` and writes the
 * CSS into the document the first time a motion is used.
 *
 * `enter` animates the new screen (`::view-transition-new(root)`) and `exit` the
 * old one (`::view-transition-old(root)`). Going from A to B uses A's exit and
 * B's enter together.
 */
export const MotionSchema = Schema.TaggedStruct("Motion", {
  /** The View Transition type. */
  name: Schema.String,
  /** What animates it; empty for a type whose CSS the app writes. */
  css: Schema.String,
})
export type Motion = typeof MotionSchema.Type

/** A motion, or the name of a View Transition type the app animates itself. */
export const MotionInput = Schema.Union([MotionSchema, Schema.String])
export type MotionInput = typeof MotionInput.Type

/** How long a motion takes, in milliseconds, and its easing. */
export const Timing = Schema.Struct({
  duration: Schema.optional(Schema.Number),
  easing: Schema.optional(Schema.String),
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
export const Side = Schema.Literals(["start", "end", "bottom"])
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
const asMotion: (input: MotionInput) => Motion = Match.type<MotionInput>().pipe(
  Match.when(Match.string, (name) => Motion.named(name)),
  Match.orElse((motion) => motion),
)

/** The motion an app gave, if it gave one: the one place its `undefined` is read. */
export const motionOf = (input: MotionInput | undefined): Option.Option<Motion> =>
  Option.map(Option.fromNullishOr(input), asMotion)

/** What each document's sheet holds already: a document has its own, so a second one
 * (another request's on a server, a test's) is written its motions too. */
const written = new WeakMap<Document, Set<string>>()
const writtenIn = (document: Document): Set<string> => {
  const names = written.get(document) ?? new Set<string>()
  written.set(document, names)
  return names
}

const newSheet = (document: Document): HTMLStyleElement => {
  const sheet = document.createElement("style")
  sheet.dataset.effectRouterMotion = ""
  document.head.append(sheet)
  return sheet
}
const sheetIn = (document: Document): HTMLStyleElement =>
  document.querySelector<HTMLStyleElement>("style[data-effect-router-motion]") ?? newSheet(document)

/** Writes a motion's CSS into a document, once for that document. A motion with no
 * CSS is a type the app animates: there is nothing to write. */
export const install = (document: Document, motion: Motion): void => {
  const names = writtenIn(document)
  if (motion.css === "" || names.has(motion.name)) return
  names.add(motion.name)
  sheetIn(document).append(motion.css + "\n")
}
