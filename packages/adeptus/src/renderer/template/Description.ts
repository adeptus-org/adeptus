/**
 * What a template becomes: names checked by schema, and the recursive description
 * the server writes as HTML and the browser builds as elements. A leaf: the writers
 * (`TemplateHtml`, `TemplateDom`) and the template (`Template`) all read it.
 */
import { Equal, Option, Predicate, Schema } from "effect"
import type { Effect, Result, Scope } from "effect"
import type { Identity, Prior } from "./Identity"
import type { InvalidTemplate } from "./errors"
import type { InspectedDescription } from "./Inspect"
import type { ViewTools } from "../view/DomHost"
import type { RegionWriter } from "../view/ViewRenderer"

// Names ----------------------------------------------------------------------------

/** Elements whose content HTML parses by rules of its own: a template never writes them. */
const specialTags: ReadonlySet<string> = new Set([
  "script",
  "style",
  "plaintext",
  "xmp",
  "iframe",
  "noscript",
  "noembed",
  "noframes",
  "template",
])

/** An element's name a template may write: HTML lowercase or SVG camelCase, none of the special ones.
 *
 * @since 0.1.0
 * @category Components
 */
export const TagName = /*#__PURE__*/ Schema.String.check(
  /*#__PURE__*/ Schema.isPattern(/^[a-z][a-zA-Z0-9-]*$/),
  /*#__PURE__*/ Schema.makeFilter(
    (tag: string) => !specialTags.has(tag.toLowerCase()) || `<${tag}> parses its content by rules of its own`,
  ),
).pipe(/*#__PURE__*/ Schema.brand("TagName"))
export type TagName = typeof TagName.Type

/** An attribute's name a template may write: an event handler goes in `on`, never in an attribute.
 *
 * @since 0.1.0
 * @category Components
 */
export const AttributeName = /*#__PURE__*/ Schema.String.check(
  /*#__PURE__*/ Schema.isPattern(/^[a-zA-Z_:][a-zA-Z0-9:._-]*$/),
  /*#__PURE__*/ Schema.makeFilter((name: string) => !/^on/i.test(name) || "event handlers go in `on`"),
).pipe(/*#__PURE__*/ Schema.brand("AttributeName"))
export type AttributeName = typeof AttributeName.Type

// What only the browser uses ------------------------------------------------------

/** A bound element ref created by `Page.ref(...)`: carries its module-level definition
 * identity, explicit capture values (compared field-by-field with `Equal.equals`), and
 * the scoped Effect that runs while the element is mounted in the browser.
 *
 * @since 0.1.0
 * @category Components
 */
export interface RefBinding<in E extends Element = AnyElement, out C = never> {
  readonly _tag: "RefBinding"
  /** Module-level definition identity: compared by reference (`===`). */
  readonly definition: object
  /** Explicit capture values: compared shallowly field-by-field with `Equal.equals`. */
  readonly capture: unknown
  /** Called after each successful placement, including updates that keep the same ref scope. */
  readonly commit?: (element: E) => void
  /** Runs inside the element's `Scope` with the level's services. */
  readonly run: (element: E, tools: ViewTools, signal: AbortSignal) => Effect.Effect<unknown, never, Scope.Scope | C>
  /** Phantom type for browser-only services required by this ref. */
  readonly "~clientNeeds"?: () => C
}

/** A bound element ref as the DOM mounter hears it. */
export type Ref = RefBinding<RefTarget, unknown>

export const isRefBinding = (value: unknown): value is Ref =>
  Predicate.isTagged(value, "RefBinding") && Predicate.hasProperty(value, "run") && Predicate.isFunction(value.run)

const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Array.isArray(value)

const sameCapture = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    if (keysA.length !== keysB.length) return false
    return keysA.every((key) => Object.hasOwn(b, key) && Equal.equals(a[key], b[key]))
  }
  return Equal.equals(a, b)
}

/** True when two refs name the same module-level definition with equal captures. */
export const sameRef = (was: Option.Option<Ref>, next: Option.Option<Ref>): boolean => {
  if (Option.isNone(was) && Option.isNone(next)) return true
  if (Option.isSome(was) && Option.isSome(next)) {
    return was.value.definition === next.value.definition && sameCapture(was.value.capture, next.value.capture)
  }
  return false
}

/** What an element does on an event, by the event's name. A handler that returns an
 * Effect has it run by the renderer for as long as its view is on screen (a click that
 * changes a service of its level): one with an error left does not compile. */
export type Handler = ElementHandler<Event>
export type Events = Readonly<Record<string, Handler>>

// What a template's author writes, typed by the element it is written on. The DOM
// mounter hears every element as an `Element` and every event as an `Event`: these
// say the kind `el("dialog", …)` makes, and the event `click` brings.

/** The mounter handles HTML and SVG nodes. Unqualified refs retain the HTML default. */
export type RefTarget = Element
export type AnyElement = HTMLElement

/** A ref of an element of its own kind: `el("dialog", { ref: dialogRef() })` hands it
 * the dialog. One written for any element is one for a dialog too; one written for a
 * dialog is none for a div. */
export type ElementRef<E extends Element, C = never> = RefBinding<E, C>

/** What an element does on one event, handed that event's own kind. */
export type ElementHandler<Ev extends Event> = (event: Ev) => void | Effect.Effect<unknown>

/** An event heard on an element of kind `E`: its `currentTarget` is that element. */
export type EventOn<Ev extends Event, E extends Element> = Ev & { readonly currentTarget: E }

/** An element's listeners: each of the DOM's events by its name, handed its own kind
 * of event (`click` a `MouseEvent`); an event of the app's own, named with a dash, a
 * plain `Event`. A name the DOM does not have is a typo, and does not compile. Each is
 * handed the event with its `currentTarget` as the element it is written on
 * (`el("input", …)`: an `HTMLInputElement`). */
export type ElementEvents<E extends Element = Element> = {
  readonly [K in keyof HTMLElementEventMap]?: ElementHandler<EventOn<HTMLElementEventMap[K], E>>
} & { readonly [custom: `${string}-${string}`]: ElementHandler<EventOn<Event, E>> }

/**
 * Widen the checked ref and event map once at the DOM boundary. The mounter
 * creates each ref's element by its checked tag and namespace. An event handler
 * only receives the event of the key under which the browser registered it.
 */
export const heardBy = (attrs: {
  readonly ref?: ElementRef<never, unknown> | undefined
  readonly on?: ElementEvents<never> | undefined
}): Pick<ElementDescription, "ref" | "on"> => ({
  ref: Option.filter(Option.fromNullishOr(attrs.ref), isRefBinding),
  on: (attrs.on ?? {}) as Events,
})

/** Follows one of a component's refs for as long as `until` does not abort, calling
 * `changed` with each value after the one it holds now. */
/** Follows refs until `until` aborts: `changed` says one changed, to be drawn soon;
 * `drawNow` draws at once what changed, for a keeper that settles a whole step. */
export type Following = (tools: ViewTools, changed: () => void, until: AbortSignal, drawNow: () => void) => void

/**
 * A component that follows refs of its services, as its element carries it: what it
 * follows, and its description made again, with what those refs hold by then. The
 * browser draws the element again, alone, when one of them changes; a server writes it
 * once.
 */
export interface Live {
  readonly follows: ReadonlyArray<Following>
  readonly again: (prior?: Prior) => Result.Result<ElementDescription, InvalidTemplate>
}

// What goes on the wire -------------------------------------------------------------

/** A function, which a schema can only say is one. */
const Handler = /*#__PURE__*/ Schema.declare((value): value is Handler => Predicate.isFunction(value))
const RefSchema = /*#__PURE__*/ Schema.declare(isRefBinding)

/** An element as the writer and the DOM agree on it: its name and attributes checked,
 * with what only the browser uses (`ref`, `on`) beside them. */
export interface ElementDescription {
  readonly _tag: "Element"
  readonly tag: TagName
  /** XML namespace for SVG elements (`ui.svg`); omitted for HTML elements (`ui.el`). */
  readonly ns?: "svg" | undefined
  /** Each name checked by `AttributeName` when the template is described. */
  readonly attributes: Readonly<Record<string, string>>
  readonly ref: Option.Option<Ref>
  readonly on: Events
  readonly children: ReadonlyArray<Description>
  /** For an explicit textarea value, update the live control when the declaration changes. */
  readonly textareaValue?: string | undefined
  /** Only on the element of a component that follows refs. */
  readonly live?: Live | undefined
  /** True on a projected `ui.stream` region placeholder during a component's own `live.again()`
   * re-draw: tells the DOM reconciler to keep the mounted region element and its children untouched. */
  readonly preserveChildren?: boolean | undefined
  /** What an inspector reads of it: only when described for one. */
  readonly inspected?: InspectedDescription | undefined
  /** Who it is among its siblings and whose state it holds: what the browser matches a
   * mount against. Only on a description for the browser; never written as HTML. */
  readonly identity?: Identity | undefined
}
export interface TextDescription {
  readonly _tag: "Text"
  readonly text: string
}
export type Description = ElementDescription | TextDescription

/** The description of a view, as a schema: recursive, element by element.
 *
 * @since 0.1.0
 * @category Components
 */
export const Description: Schema.Schema<Description> = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Text", { text: Schema.String }),
  /*#__PURE__*/ Schema.TaggedStruct("Element", {
    tag: TagName,
    ns: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Literals(["svg"])),
    attributes: /*#__PURE__*/ Schema.Record(Schema.String, Schema.String),
    ref: /*#__PURE__*/ Schema.Option(RefSchema),
    on: /*#__PURE__*/ Schema.Record(Schema.String, Handler),
    children: /*#__PURE__*/ Schema.Array(/*#__PURE__*/ Schema.suspend((): Schema.Schema<Description> => Description)),
    textareaValue: /*#__PURE__*/ Schema.optional(Schema.String),
    live: /*#__PURE__*/ Schema.optional(
      /*#__PURE__*/ Schema.declare(
        (value): value is Live => Predicate.hasProperty(value, "again") && Predicate.isFunction(value.again),
      ),
    ),
    preserveChildren: /*#__PURE__*/ Schema.optional(Schema.Boolean),
    inspected: /*#__PURE__*/ Schema.optional(
      /*#__PURE__*/ Schema.declare((value): value is InspectedDescription => Predicate.isObject(value)),
    ),
    identity: /*#__PURE__*/ Schema.optional(
      /*#__PURE__*/ Schema.declare((value): value is Identity => Predicate.hasProperty(value, "position")),
    ),
  }),
])

/** One description and what streams into it. */
export interface Described {
  readonly node: ElementDescription
  readonly regions: ReadonlyArray<RegionWriter<InvalidTemplate>>
}
