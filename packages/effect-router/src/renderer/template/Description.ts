/**
 * What a template becomes: names checked by schema, and the recursive description
 * the server writes as HTML and the browser builds as elements. A leaf: the writers
 * (`TemplateHtml`, `TemplateDom`) and the template (`Template`) all read it.
 */
import { Option, Predicate, Schema } from "effect"
import type { Effect, Result } from "effect"
import type { InvalidTemplate } from "./errors"
import type { ViewTools } from "../../dom/DomView"
import type { RegionWriter } from "../view/ViewRenderer"

// Names ----------------------------------------------------------------------------

/** Elements whose content HTML parses by rules of its own: a template never writes them. */
const specialTags: ReadonlySet<string> = new Set(["script", "style", "plaintext", "xmp", "iframe", "noscript", "noembed", "noframes", "template"])

/** An element's name a template may write: lowercase, and none of the special ones. */
export const TagName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9-]*$/),
  Schema.makeFilter((tag: string) => !specialTags.has(tag) || `<${tag}> parses its content by rules of its own`),
).pipe(Schema.brand("TagName"))
export type TagName = typeof TagName.Type

/** An attribute's name a template may write: an event handler goes in `on`, never in an attribute. */
export const AttributeName = Schema.String.check(
  Schema.isPattern(/^[a-zA-Z_:][a-zA-Z0-9:._-]*$/),
  Schema.makeFilter((name: string) => !/^on/i.test(name) || "event handlers go in `on`"),
).pipe(Schema.brand("AttributeName"))
export type AttributeName = typeof AttributeName.Type

// What only the browser uses ------------------------------------------------------

/** Called once an element is in the document, with its view's tools and a signal that
 * ends with the element (or with the view). Browser-only work belongs here. */
export type Ref = ElementRef<AnyElement>
/** Event listeners by event name. */
/** What an element does on an event, by the event's name. A handler that returns an
 * Effect has it run by the renderer for as long as its view is on screen (a click that
 * changes a service of its level): one with an error left does not compile. */
export type Handler = ElementHandler<Event>
export type Events = Readonly<Record<string, Handler>>

// What a template's author writes, typed by the element it is written on. The DOM
// mounter hears every element as an `HTMLElement` and every event as an `Event`: these
// say the kind `el("dialog", …)` makes, and the event `click` brings.

/** Any element a template makes. */
export type AnyElement = HTMLElement

/** A ref of an element of its own kind: `el("dialog", { ref })` hands it the dialog.
 * One written for any element is one for a dialog too; one written for a dialog is
 * none for a div. */
export type ElementRef<E extends AnyElement> = (element: E, tools: ViewTools, signal: AbortSignal) => void

/** What an element does on one event, handed that event's own kind. */
export type ElementHandler<Ev extends Event> = (event: Ev) => void | Effect.Effect<unknown>

/** An element's listeners: each of the DOM's events by its name, handed its own kind
 * of event (`click` a `MouseEvent`); an event of the app's own, named with a dash, a
 * plain `Event`. A name the DOM does not have is a typo, and does not compile. */
export type ElementEvents =
  & { readonly [K in keyof HTMLElementEventMap]?: ElementHandler<HTMLElementEventMap[K]> }
  & { readonly [custom: `${string}-${string}`]: ElementHandler<Event> }

/**
 * A node's ref and listeners as the mounter hears them: every element an
 * `HTMLElement`, every event an `Event`. The two widenings of the template family, both
 * here: the mounter makes each element from the very tag its ref was typed by
 * (`createElement(tag)`), and the DOM hands each listener the event its name says, so
 * what the author's types said still holds when they are called.
 */
export const heardBy = (attrs: { readonly ref?: ElementRef<never> | undefined; readonly on?: ElementEvents | undefined }): Pick<ElementDescription, "ref" | "on"> => ({
  ref: Option.map(Option.fromNullishOr(attrs.ref), (ref) => ref as Ref),
  on: (attrs.on ?? {}) as Events,
})

/** Follows one of a component's refs for as long as `until` does not abort, calling
 * `changed` with each value after the one it holds now. */
export type Following = (tools: ViewTools, changed: () => void, until: AbortSignal) => void

/**
 * A component that follows refs of its services, as its element carries it: what it
 * follows, and its description made again, with what those refs hold by then. The
 * browser draws the element again, alone, when one of them changes; a server writes it
 * once.
 */
export interface Live {
  readonly follows: ReadonlyArray<Following>
  readonly again: () => Result.Result<ElementDescription, InvalidTemplate>
}

// What goes on the wire -------------------------------------------------------------

/** A function, which a schema can only say is one. */
const Handler = Schema.declare((value): value is Handler => Predicate.isFunction(value))
const RefSchema = Schema.declare((value): value is Ref => Predicate.isFunction(value))

/** An element as the writer and the DOM agree on it: its name and attributes checked,
 * with what only the browser uses (`ref`, `on`) beside them. */
export interface ElementDescription {
  readonly _tag: "Element"
  readonly tag: TagName
  /** Each name checked by `AttributeName` when the template is described. */
  readonly attributes: Readonly<Record<string, string>>
  readonly ref: Option.Option<Ref>
  readonly on: Events
  readonly children: ReadonlyArray<Description>
  /** Only on the element of a component that follows refs. */
  readonly live?: Live | undefined
}
export interface TextDescription {
  readonly _tag: "Text"
  readonly text: string
}
export type Description = ElementDescription | TextDescription

/** The description of a view, as a schema: recursive, element by element. */
export const Description: Schema.Schema<Description> = Schema.Union([
  Schema.TaggedStruct("Text", { text: Schema.String }),
  Schema.TaggedStruct("Element", {
    tag: TagName,
    attributes: Schema.Record(Schema.String, Schema.String),
    ref: Schema.Option(RefSchema),
    on: Schema.Record(Schema.String, Handler),
    children: Schema.Array(Schema.suspend((): Schema.Schema<Description> => Description)),
    live: Schema.optional(Schema.declare((value): value is Live => Predicate.hasProperty(value, "again") && Predicate.isFunction(value.again))),
  }),
])

/** One description and what streams into it. */
export interface Described {
  readonly node: ElementDescription
  readonly regions: ReadonlyArray<RegionWriter>
}

