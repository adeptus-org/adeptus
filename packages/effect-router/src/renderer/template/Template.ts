import { Array as Arr, Boolean as Bool, Effect, Match, MutableHashMap, MutableRef, Option, Predicate, Record, Result, Schema } from "effect"
import type { AnyRoute, ResourceState } from "../../core/Route"
import { unsafeCoerce } from "../../core/coerce"
import type { DescribedView, ReadyProps, ViewTools } from "../../web/View"
import { described, RendererFamily } from "../../web/View"
import { escapeAttribute, escapeText } from "../Html"
import { RegionId, regionAttributes, RenderId, rootAttributes } from "../Markers"
import type { ViewScope } from "../Markers"
import type { RegionWriter, RenderedView, ServerViewTarget } from "../ViewRenderer"
import { InvalidTemplate } from "./errors"

/**
 * Templates: a view written as a tree of plain values (`ui.el`, `ui.stream`), which
 * the server writes as HTML and the browser mounts over that same HTML. A template is a
 * `DescribedView` of the template family: a value with a tag, never a function with
 * something attached, so the renderer tells it apart by its tag alone.
 *
 * What goes on the wire is a schema (`Description`): the names of its elements and
 * attributes are checked by their own schemas, and a template that breaks a rule is
 * an `InvalidTemplate`, in the error channel, never a throw.
 */

/** The family of the router's templates. */
export const TemplateFamily = RendererFamily.make("effect-router/template")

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

/** Elements that never have children. */
const voidTags: ReadonlySet<string> = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"])

// What a template is written with -------------------------------------------------

/** Called once an element is in the document, with its view's tools and a signal that
 * ends with the element (or with the view). Browser-only work belongs here. */
export type Ref = (element: HTMLElement, tools: ViewTools, signal: AbortSignal) => void
/** Event listeners by event name. */
export type Events = Readonly<Record<string, (event: Event) => void>>
/** An attribute's value: `true` writes it empty, `false` leaves it out. */
export type Attr = string | number | boolean

/** `key`, `ref` and `on` belong to the browser renderer. All other entries are HTML attributes. */
export interface Attributes {
  readonly [name: string]: Attr | Ref | Events | undefined
  readonly key?: string | number
  readonly ref?: Ref
  readonly on?: Events
}

type State = ResourceState<unknown, unknown>

/** A resource of the route, as a template names it: drawn only through `ui.stream`. */
export interface ResourceRef<S> {
  readonly _tag: "ResourceRef"
  readonly name: string
  readonly state: S
}

export interface TemplateElement {
  readonly _tag: "Element"
  readonly tag: string
  readonly attrs: Attributes
  readonly children: ReadonlyArray<TemplateNode>
}

/** A resource's place: its state drawn now, and drawn again as it arrives. */
export interface Region {
  readonly _tag: "Region"
  readonly attrs: Attributes
  readonly resource: ResourceRef<State>
  readonly draw: (state: State) => TemplateNode
}

export interface Text {
  readonly _tag: "Text"
  readonly text: string
}

/** Children with no element of their own: none at all, to draw nothing. */
export interface Fragment {
  readonly _tag: "Fragment"
  readonly children: ReadonlyArray<TemplateNode>
}

export type TemplateNode = TemplateElement | Region | Text | Fragment

/** What a template takes as a child: a node, or text (a number is its text). */
export type Child = TemplateNode | string | number

const nodeOf = (child: Child): TemplateNode =>
  Match.value(child).pipe(
    Match.when(Predicate.isString, (text): TemplateNode => ({ _tag: "Text", text })),
    Match.when(Predicate.isNumber, (value): TemplateNode => ({ _tag: "Text", text: String(value) })),
    Match.orElse((node) => node),
  )

type Branches<S extends State> = {
  readonly loading: () => Child
  readonly ready: (value: Extract<S, { _tag: "Ready" }>["value"]) => Child
  readonly error: (error: Extract<S, { _tag: "Failed" }>["error"]) => Child
}

export type TemplatePage<R extends AnyRoute> = Pick<ReadyProps<R>, "data" | "dataKey" | "params" | "search" | "url" | "href"> & {
  readonly resources: { readonly [K in keyof ReadyProps<R>["resources"]]: ResourceRef<ReadyProps<R>["resources"][K]> }
}

const nothing: Fragment = { _tag: "Fragment", children: [] }

const ui = {
  /** An element, its attributes, and its children. */
  el(tag: keyof HTMLElementTagNameMap, attrs: Attributes, ...children: ReadonlyArray<Child>): TemplateElement {
    return { _tag: "Element", tag, attrs, children: children.map(nodeOf) }
  },
  /** Read a resource in the surrounding template. Later values update the view
   * during client reconciliation without introducing a streamed HTML region. */
  read<S extends State>(resource: ResourceRef<S>): S {
    return resource.state
  },
  /** Text, said as a node. */
  text(text: string): Text {
    return { _tag: "Text", text }
  },
  /** Children side by side, with no element around them. */
  fragment(...children: ReadonlyArray<Child>): Fragment {
    return { _tag: "Fragment", children: children.map(nodeOf) }
  },
  /** What a value that may be absent draws: nothing when it is. */
  option<A>(value: Option.Option<A>, draw: (value: A) => Child): TemplateNode {
    return Option.match(value, { onNone: () => nothing, onSome: (present) => nodeOf(draw(present)) })
  },
  /** What a condition draws: nothing when it does not hold. */
  when(condition: boolean, draw: () => Child): TemplateNode {
    return ui.option(Option.liftPredicate(condition, (holds) => holds), draw)
  },
  /** A resource's region: each of its states drawn by its branch, the value and the error typed by the route. */
  stream<S extends State>(resource: ResourceRef<S>, branches: Branches<S>, attrs: Attributes = {}): Region {
    return {
      _tag: "Region",
      resource,
      attrs,
      // The region's state is its resource's: typed by the route, held as any resource's.
      draw: (state) =>
        nodeOf(Match.valueTags(state, {
          Loading: () => branches.loading(),
          Ready: (ready) => branches.ready(unsafeCoerce(ready.value)),
          Failed: (failed) => branches.error(unsafeCoerce(failed.error)),
        })),
    }
  },
}
export type TemplateUI = typeof ui

export type TemplateScreen<P extends ViewTools> = Omit<P, keyof ViewTools> & Pick<ViewTools, "url" | "href">

// What goes on the wire -------------------------------------------------------------

/** A function, which a schema can only say is one. */
const Handler = Schema.declare((value): value is (event: Event) => void => Predicate.isFunction(value))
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
  }),
])

// From a template to its description ------------------------------------------------

/** A region's last drawn branch: kept while its state is the same, so a sibling's
 * change does not draw it again. */
interface CachedBranch {
  readonly state: State
  readonly children: ReadonlyArray<Description>
}
export type BranchCache = MutableHashMap.MutableHashMap<RegionId, CachedBranch>

/** What a state shows: compared by identity, as the router keeps it. */
const shownOf: (state: State) => unknown = Match.valueTags({
  Loading: () => undefined,
  Ready: (ready) => ready.value,
  Failed: (failed) => failed.error,
})
const sameState = (a: State, b: State): boolean => a === b || (a._tag === b._tag && shownOf(a) === shownOf(b))

/** Where a description is written for: the render that adopts it, its scope within
 * that render (what its regions' ids begin with), and the branches it may keep. */
export interface Writing {
  readonly render: Option.Option<RenderId>
  readonly prefix: string
  readonly cache: Option.Option<BranchCache>
}

/** One description and what streams into it. */
export interface Described {
  readonly node: ElementDescription
  readonly regions: ReadonlyArray<RegionWriter>
}

const invalid = (reason: InvalidTemplate["reason"], detail: string) => new InvalidTemplate({ reason, detail })

const decodeTag = (tag: string): Result.Result<TagName, InvalidTemplate> =>
  Result.mapError(Schema.decodeUnknownResult(TagName)(tag), (issue) => invalid("UnsupportedTag", `${tag}: ${issue.message}`))
const decodeAttribute = (name: string): Result.Result<AttributeName, InvalidTemplate> =>
  Result.mapError(Schema.decodeUnknownResult(AttributeName)(name), (issue) => invalid("InvalidAttribute", `${name}: ${issue.message}`))

/** What the browser renderer reads itself, never written as an attribute. */
const ownedByRenderer: ReadonlySet<string> = new Set(["on", "ref", "key"])

/** An attribute's value as HTML writes it: none for `false` and for what is not one. */
const written = (value: Attributes[string]): Option.Option<string> =>
  Match.value(value).pipe(
    Match.when(true, () => Option.some("")),
    Match.when(Predicate.isString, (text) => Option.some(text)),
    Match.when(Predicate.isNumber, (number) => Option.some(String(number))),
    Match.orElse(() => Option.none()),
  )

const attributesOf = (attrs: Attributes): Result.Result<Readonly<Record<string, string>>, InvalidTemplate> =>
  Result.map(
    Result.all(
      Object.entries(attrs)
        .filter(([name]) => !ownedByRenderer.has(name))
        .flatMap(([name, value]) => Option.toArray(Option.map(written(value), (text) => [name, text] as const)))
        .map(([name, text]) => Result.map(decodeAttribute(name), (checked) => [checked, text] as const)),
    ),
    (entries) => ({
      ...Object.fromEntries(entries),
      ...Option.match(Option.fromNullishOr(attrs.key), {
        onNone: () => Record.empty<string, string>(),
        onSome: (key) => ({ "data-router-key": String(key) }),
      }),
    }),
  )

/** Children as the wire has them: nothing for an empty text, fragments opened, and
 * adjacent texts joined, as the HTML parser joins them. */
const isText = (node: Description): node is TextDescription => node._tag === "Text"
const joined = (children: ReadonlyArray<Description>): ReadonlyArray<Description> =>
  Arr.reduce(children.filter((child) => !isText(child) || child.text !== ""), [] as ReadonlyArray<Description>, (done, child) =>
    Option.match(
      Option.all({ previous: Option.flatMap(Arr.last(done), (last) => Option.liftPredicate(last, isText)), next: Option.liftPredicate(child, isText) }),
      {
        onNone: () => [...done, child],
        onSome: ({ previous, next }) => [...done.slice(0, -1), { _tag: "Text" as const, text: previous.text + next.text }],
      },
    ))

/**
 * Describes a template for a writing: each element's name and attributes checked,
 * each region given its id, its state drawn (or its branch kept, if the cache holds it
 * for the same state), and its writer for the HTML sent later. A region inside another
 * is refused: the late patch of the outer one would drop the inner one.
 */
export const describe = (root: TemplateElement, writing: Writing): Result.Result<Described, InvalidTemplate> => {
  const occurrences = MutableHashMap.empty<string, number>()
  const regions: Array<RegionWriter> = []
  const used = new Set<RegionId>()

  const visitAll = (nodes: ReadonlyArray<TemplateNode>, inRegion: boolean): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Result.map(Result.all(nodes.map((node) => visit(node, inRegion))), (each) => joined(each.flat()))

  const element = (node: TemplateElement, inRegion: boolean): Result.Result<ElementDescription, InvalidTemplate> =>
    Result.flatMap(
      Result.all({ tag: decodeTag(node.tag), attributes: attributesOf(node.attrs), children: visitAll(node.children, inRegion) }),
      ({ tag, attributes, children }) =>
        Result.liftPredicate(
          { _tag: "Element" as const, tag, attributes, children, ref: Option.fromNullishOr(node.attrs.ref), on: node.attrs.on ?? {} },
          (described) => !voidTags.has(described.tag) || described.children.length === 0,
          () => invalid("VoidChildren", tag),
        ),
    )

  const region = (node: Region): Result.Result<ElementDescription, InvalidTemplate> => {
    const name = node.resource.name
    const state = node.resource.state
    const occurrence = Option.getOrElse(MutableHashMap.get(occurrences, name), () => 0)
    MutableHashMap.set(occurrences, name, occurrence + 1)
    const id = RegionId.make([...Option.toArray(Option.liftPredicate(writing.prefix, (prefix) => prefix !== "")), `r${occurrence}-${encodeURIComponent(name)}`].join("/"))
    used.add(id)
    const branch = (next: State) => visitAll([node.draw(next)], true)
    regions.push({ name, id, html: (next) => Effect.fromResult(Result.map(branch(next), (children) => children.map((child) => htmlOf(child)).join(""))) })
    const kept = Option.filter(
      Option.flatMap(writing.cache, (cache) => MutableHashMap.get(cache, id)),
      (cached) => sameState(cached.state, state),
    )
    const children = Option.match(kept, {
      onSome: (cached) => Result.succeed(cached.children),
      onNone: () => Result.tap(branch(state), (drawn) => {
        for (const cache of Option.toArray(writing.cache)) MutableHashMap.set(cache, id, { state, children: drawn })
      }),
    })
    return Result.flatMap(
      element({ _tag: "Element", tag: "div", attrs: { ...node.attrs, ...regionAttributes(writing.render, id, state._tag) }, children: [] }, true),
      (wrapper) => Result.map(children, (drawn) => ({ ...wrapper, children: drawn })),
    )
  }

  const visit = (node: TemplateNode, inRegion: boolean): Result.Result<ReadonlyArray<Description>, InvalidTemplate> =>
    Match.valueTags(node, {
      Text: (text) => Result.succeed([{ _tag: "Text" as const, text: text.text }]),
      Fragment: (fragment) => visitAll(fragment.children, inRegion),
      Element: (el) => Result.map(element(el, inRegion), (described) => [described]),
      Region: (inner) =>
        Result.map(
          Result.flatMap(Result.liftPredicate(inner, () => !inRegion, () => invalid("NestedRegion", inner.resource.name)), region),
          (described) => [described],
        ),
    })

  return Result.map(element(root, false), (node) => {
    // A region no longer drawn takes its kept branch with it.
    for (const cache of Option.toArray(writing.cache)) {
      for (const id of Array.from(MutableHashMap.keys(cache)).filter((one) => !used.has(one))) MutableHashMap.remove(cache, id)
    }
    return { node, regions }
  })
}

// From a description to HTML -------------------------------------------------------

/** Where an element is a slot of the router's: the outlet its children are drawn in,
 * or the frame's slot its page is drawn in. */
const slotOf = (node: ElementDescription): Option.Option<"outlet" | "frame"> =>
  Option.orElse(
    Option.as(Option.liftPredicate(node, (element) => Object.hasOwn(element.attributes, "data-router-outlet")), "outlet" as const),
    () => Option.as(Option.liftPredicate(node, (element) => Object.hasOwn(element.attributes, "data-router-slot")), "frame" as const),
  )

/** What HTML drops: the first newline after these opening tags. */
const keepsLeadingNewline = (tag: string, content: string) =>
  (tag === "textarea" || tag === "pre") && content.startsWith("\n")

/** Already written HTML for the router's slots. */
export type Slots = { readonly outlet: Option.Option<string>; readonly frame: Option.Option<string> }
export const noSlots: Slots = { outlet: Option.none(), frame: Option.none() }

/** A description as HTML: each slot of the router's holds the HTML given for it. */
export const htmlOf = (node: Description, slots: Slots = noSlots): string =>
  Match.valueTags(node, {
    Text: ({ text }) => escapeText(text),
    Element: (element) => {
      const open = `<${element.tag}${Object.entries(element.attributes).map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join("")}>`
      const content = Option.getOrElse(
        Option.flatMap(slotOf(element), (slot) => slots[slot]),
        () => element.children.map((child) => htmlOf(child, slots)).join(""),
      )
      const leading = Option.getOrElse(Option.as(Option.liftPredicate(content, (text) => keepsLeadingNewline(element.tag, text)), "\n"), () => "")
      return Bool.match(voidTags.has(element.tag), {
        onTrue: () => open,
        onFalse: () => open + leading + content + `</${element.tag}>`,
      })
    },
  })

/** The slots a description has. */
const slotsIn = (node: Description): ReadonlyArray<"outlet" | "frame"> =>
  Match.valueTags(node, {
    Text: () => [],
    Element: (element) => [...Option.toArray(slotOf(element)), ...element.children.flatMap(slotsIn)],
  })

/** A described view written whole for a server's render, its root marked so the browser
 * can adopt it, and every slot given filled once. */
export const writeView = (described: Described, target: ServerViewTarget): Result.Result<RenderedView, InvalidTemplate> => {
  const found = slotsIn(described.node)
  const missing = (["outlet", "frame"] as const).filter((slot) => Option.isSome(target.slots[slot]) && !found.includes(slot))
  return Result.map(
    Result.liftPredicate(missing, Arr.isArrayEmpty, (slots) => invalid("MissingSlot", slots.join(", "))),
    () => ({
      html: htmlOf({ ...described.node, attributes: { ...described.node.attributes, ...rootAttributes(target) } }, target.slots),
      regions: described.regions,
    }),
  )
}

// Templates ------------------------------------------------------------------------

/** What a template is given: its route's input with each resource named for `ui.stream`. */
const pageOf = <Page>(input: { readonly resources?: unknown }): Page =>
  unsafeCoerce<Page>({
    ...input,
    resources: Record.map(unsafeCoerce<Record<string, State>>(input.resources ?? {}), (state, name): ResourceRef<State> => ({ _tag: "ResourceRef", name, state })),
  })

/** What a template view describes: its tree. */
export type TemplateView<Props> = DescribedView<Props, TemplateElement>

/** A route's page as a template: it can be written before a DOM exists, on a server. */
export const template = <R extends AnyRoute>(
  _route: R, draw: (page: TemplatePage<R>, tools: TemplateUI) => TemplateElement,
): TemplateView<ReadyProps<R>> =>
  described(TemplateFamily, (props: ReadyProps<R>) => draw(pageOf<TemplatePage<R>>(props), ui))

/** A loading, error, frame or not-found view. Browser-only work belongs in events or refs. */
export const screen = <P extends ViewTools = ViewTools>(
  draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement,
): TemplateView<P> =>
  described(TemplateFamily, (props: P) => draw(props, ui))

/** Whether a view is one of the router's templates. */
export const isTemplate = <Props>(view: DescribedView<Props>): view is TemplateView<Props> => view.family === TemplateFamily

/** The scope a server's render marked an adopted root with. */
export const scopeOf = (root: Option.Option<Element>): string =>
  Option.getOrElse(Option.flatMap(root, (element) => Option.fromNullishOr(element.getAttribute("data-router-scope"))), () => "")

/** The render that wrote an adopted root, if one did. */
export const renderOf = (root: Option.Option<Element>): Option.Option<RenderId> =>
  Option.flatMap(root, (element) =>
    Option.flatMap(Option.fromNullishOr(element.getAttribute("data-router-render")), (text) => Schema.decodeUnknownOption(RenderId)(text)))

/** Writes a template for a server's render. */
export const renderTemplate = <Props>(view: TemplateView<Props>, input: Props, target: ServerViewTarget): Result.Result<RenderedView, InvalidTemplate> =>
  Result.flatMap(
    describe(view.describe(input), { render: Option.some(target.render), prefix: target.scope, cache: Option.none() }),
    (described) => writeView(described, target),
  )

export type { ViewScope }

/** The inputs a template's ready view was last drawn with: what its kept branches belong to. */
export interface Inputs {
  readonly data: unknown
  readonly search: unknown
}
export const lastInputs = (inputs: Inputs) => MutableRef.make(inputs)
