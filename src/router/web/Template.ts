import type { AnyRoute, ResourceState } from "../core/Route"
import { unsafeCoerce } from "../core/coerce"
import type { ReadyProps, View, ViewTools } from "./View"
import { mountDescription } from "./TemplateDom"

type Attr = string | number | boolean | null | undefined
type Ref = (element: HTMLElement, tools: ViewTools, signal: AbortSignal) => void
type Events = Readonly<Record<string, (event: Event) => void>>

/** key, ref and on belong to the browser renderer. All other entries are HTML attributes. */
export interface Attributes {
  readonly [name: string]: Attr | Ref | Events
  readonly key?: string | number
  readonly ref?: Ref
  readonly on?: Events
}

export interface TemplateElement {
  readonly tag: string
  readonly attrs: Attributes
  readonly children: readonly TemplateNode[]
}

type State = ResourceState<unknown, unknown>
const resourceId = Symbol("RouteResource")
interface ResourceRef<S> {
  readonly [resourceId]: S
  readonly name: string
}

interface Region {
  readonly attrs: Attributes
  readonly resource: ResourceRef<State>
  readonly draw: (state: State) => TemplateNode
}

export type TemplateNode = TemplateElement | Region | string | number | false | null | undefined

type Branches<S extends State> = {
  readonly loading: () => TemplateNode
  readonly ready: (value: Extract<S, { _tag: "Ready" }>["value"]) => TemplateNode
  readonly error: (error: Extract<S, { _tag: "Failed" }>["error"]) => TemplateNode
}

export type TemplatePage<R extends AnyRoute> = Pick<ReadyProps<R>, "data" | "dataKey" | "params" | "search" | "url" | "href"> & {
  readonly resources: { readonly [K in keyof ReadyProps<R>["resources"]]: ResourceRef<ReadyProps<R>["resources"][K]> }
}

const ui = {
  el(tag: keyof HTMLElementTagNameMap, attrs: Attributes, ...children: readonly TemplateNode[]): TemplateElement {
    return { tag, attrs, children }
  },
  stream<S extends State>(resource: ResourceRef<S>, branches: Branches<S>, attrs: Attributes = {}): Region {
    return {
      resource, attrs,
      draw(state) {
        switch (state._tag) {
          case "Ready": return branches.ready(unsafeCoerce(state.value))
          case "Failed": return branches.error(unsafeCoerce(state.error))
          case "Loading": return branches.loading()
        }
      },
    }
  },
}
export type TemplateUI = typeof ui

export interface TemplateInput {
  readonly href: ViewTools["href"]
  readonly url: URL
  readonly params?: unknown
  readonly search?: unknown
  readonly data?: unknown
  readonly dataKey?: unknown
  readonly resources?: unknown
  readonly error?: unknown
  readonly retry?: (() => void) | null
}

export type TemplateScreen<P extends ViewTools> = Omit<P, keyof ViewTools> & Pick<ViewTools, "url" | "href">

export interface TemplateRenderOptions {
  readonly regionPrefix?: string
  /** Only the renderer supplies these already-escaped child views. */
  readonly slots?: { readonly outlet?: string; readonly frame?: string }
}

export const templateScope = (kind: "layout" | "frame" | "page", id: string | null) =>
  kind + ":" + encodeURIComponent(id ?? "")

export interface RegionWriter {
  readonly name: string
  readonly id: string
  readonly html: (state: State) => string
}

export interface TemplateView<P = never> {
  readonly render: (props: TemplateInput, render: string, options?: TemplateRenderOptions) => { readonly html: string; readonly regions: readonly RegionWriter[] }
  readonly mount: (props: P, existingRoot: Element) => Node
}

const templateId = Symbol("Page.template")
export function isTemplate<P>(view: View<P>): view is View<P> & TemplateView<P>
export function isTemplate(view: unknown): view is TemplateView
export function isTemplate(view: unknown): boolean {
  return typeof view === "function" && templateId in view
}

export function drawInto<P extends ViewTools>(view: View<P>, props: P, adopt?: Element): Node {
  return adopt && isTemplate(view) ? view.mount(props, adopt) : view(props)
}

/** What the writer and the DOM agree to put on the wire. */
export interface ElementDescription {
  readonly tag: string
  readonly attributes: Readonly<Record<string, string>>
  readonly ref?: Ref
  readonly on?: Events
  readonly children: readonly Description[]
}
export type Description = ElementDescription | string

const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"])
// These elements have special parsing rules incompatible with ordinary escaped HTML children.
const specialTags = new Set(["script", "style", "plaintext", "xmp", "iframe", "noscript", "noembed", "noframes", "template"])
const escapeText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const escapeAttribute = (text: string) => escapeText(text).replaceAll('"', "&quot;")
const htmlOf = (node: Description, slots?: Map<string, string>): string => {
  if (typeof node === "string") return escapeText(node)
  let html = "<" + node.tag
  for (const [name, value] of Object.entries(node.attributes)) html += ' ' + name + '="' + escapeAttribute(value) + '"'
  html += ">"
  if (voidTags.has(node.tag)) return html
  const slot = Object.hasOwn(node.attributes, "data-router-outlet") ? "outlet"
    : Object.hasOwn(node.attributes, "data-router-slot") ? "frame" : undefined
  const insert = slot && slots?.get(slot)
  if (slot) slots?.delete(slot)
  const content = insert ?? node.children.map(child => htmlOf(child, slots)).join("")
  // HTML strips the first newline after these opening tags.
  const leading = (node.tag === "textarea" || node.tag === "pre") && content.startsWith("\n") ? "\n" : ""
  return html + leading + content + "</" + node.tag + ">"
}

const childrenOf = (children: readonly TemplateNode[], describe: (child: TemplateNode) => Description): Description[] => {
  const result: Description[] = []
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === "") continue
    const next = describe(child)
    const previous = result.at(-1)
    if (typeof next === "string" && typeof previous === "string") result[result.length - 1] = previous + next
    else result.push(next)
  }
  return result
}

interface CachedBranch {
  readonly state: State
  readonly children: readonly Description[]
}
const sameState = (a: State, b: State) =>
  a === b || (a._tag === "Loading" && b._tag === "Loading") ||
  (a._tag === "Ready" && b._tag === "Ready" && a.value === b.value) ||
  (a._tag === "Failed" && b._tag === "Failed" && a.error === b.error)

function describe(root: TemplateElement, render: string, prefix: string, cache?: Map<string, CachedBranch>) {
  const used = new Set<string>()
  const occurrences = new Map<string, number>()
  const regions: RegionWriter[] = []
  const visit = (node: TemplateNode, insideRegion = false): Description => {
    if (node == null || node === false) return ""
    if (typeof node !== "object") return String(node)
    if ("resource" in node) {
      if (insideRegion) throw new TypeError("Nested stream regions are not supported")
      const name = node.resource.name
      const state = node.resource[resourceId]
      const occurrence = occurrences.get(name) ?? 0
      occurrences.set(name, occurrence + 1)
      const id = (prefix ? prefix + "/" : "") + "r" + occurrence + "-" + encodeURIComponent(name)
      used.add(id)
      const drawBranch = (next: State) => childrenOf([node.draw(next)], child => visit(child, true))
      regions.push({ name, id, html: next => drawBranch(next).map(child => htmlOf(child)).join("") })
      const wrapper = visit(ui.el("div", { ...node.attrs, "data-router-region": id, "data-router-state": state._tag,
        "data-state": state._tag, "data-router-render": render && state._tag === "Loading" ? render : null })) as ElementDescription
      const old = cache?.get(id)
      if (old && sameState(old.state, state)) {
        return { ...wrapper, children: old.children }
      }
      const children = drawBranch(state)
      cache?.set(id, { state, children })
      return { ...wrapper, children }
    }
    if (!/^[a-z][a-z0-9-]*$/.test(node.tag) || specialTags.has(node.tag)) throw new TypeError("Unsupported template tag: " + node.tag)
    const attributes: Record<string, string> = Object.create(null)
    for (const [name, value] of Object.entries(node.attrs)) {
      if (name === "on" || name === "ref" || name === "key" || value == null || value === false) continue
      if (!/^[a-zA-Z_:][a-zA-Z0-9:._-]*$/.test(name) || /^on/i.test(name)) throw new TypeError("Invalid template attribute: " + name)
      attributes[name] = value === true ? "" : String(value)
    }
    if (node.attrs.key !== undefined) attributes["data-router-key"] = String(node.attrs.key)
    const children = childrenOf(node.children, child => visit(child, insideRegion))
    if (voidTags.has(node.tag) && children.length) throw new TypeError("Void element has children: " + node.tag)
    return { tag: node.tag, attributes, children, ref: node.attrs.ref, on: node.attrs.on }
  }
  const node = visit(root) as ElementDescription
  if (cache) for (const id of cache.keys()) if (!used.has(id)) cache.delete(id)
  return { node, regions }
}

function renderView(node: ElementDescription, regions: readonly RegionWriter[], render: string, options?: TemplateRenderOptions) {
  const attributes = { ...node.attributes, "data-router-render": render, "data-router-scope": options?.regionPrefix ?? "" }
  const slots = new Map<string, string>(Object.entries(options?.slots ?? {}))
  const html = htmlOf({ ...node, attributes }, slots)
  if (slots.size) throw new Error("Missing template slot for " + [...slots.keys()].join(", "))
  return { html, regions }
}

/** A route owns the data and resource keys. Its template can be evaluated before a DOM exists. */
export function template<R extends AnyRoute>(_route: R, draw: (page: TemplatePage<R>, tools: TemplateUI) => TemplateElement) {
  const tree = (input: TemplateInput, render: string, prefix: string, cache?: Map<string, CachedBranch>) => {
    const states = unsafeCoerce<Record<string, State>>(input.resources)
    const resources = Object.fromEntries(Object.entries(states).map(([name, state]) => [name, { [resourceId]: state, name }]))
    return describe(draw(unsafeCoerce<TemplatePage<R>>({ ...input, resources }), ui), render, prefix, cache)
  }
  const mount = (props: ReadyProps<R>, root?: Element) => {
    const render = root?.getAttribute("data-router-render") ?? ""
    const prefix = root?.getAttribute("data-router-scope") ?? ""
    const cache = new Map<string, CachedBranch>()
    const mounted = mountDescription(props, root, tree(props, render, prefix, cache).node)
    let lastData = props.data
    let lastSearch = props.search
    props.onUpdate(next => {
      if (props.signal.aborted) return
      const changed = lastData !== next.data || lastSearch !== next.search
      if (changed) cache.clear()
      lastData = next.data
      lastSearch = next.search
      mounted.update(tree({ ...props, ...next }, render, prefix, cache).node, changed)
    })
    return mounted.root
  }
  return Object.assign((props: ReadyProps<R>) => mount(props), {
    [templateId]: true,
    mount,
    render(props: TemplateInput, render: string, options?: TemplateRenderOptions) {
      const { node, regions } = tree(props, render, options?.regionPrefix ?? "")
      return renderView(node, regions, render, options)
    },
  })
}

/** A loading, error, frame or not-found view. Browser-only work belongs in events or refs. */
export function screen<P extends ViewTools = ViewTools>(draw: (page: TemplateScreen<P>, tools: TemplateUI) => TemplateElement) {
  const mount = (props: P, root?: Element) =>
    mountDescription(props, root, describe(draw(props, ui), "", "").node).root
  return Object.assign((props: P) => mount(props), {
    [templateId]: true,
    mount,
    render(props: TemplateInput, render: string, options?: TemplateRenderOptions) {
      const { node, regions } = describe(draw(unsafeCoerce<TemplateScreen<P>>(props), ui), render, options?.regionPrefix ?? "")
      return renderView(node, regions, render, options)
    },
  })
}
