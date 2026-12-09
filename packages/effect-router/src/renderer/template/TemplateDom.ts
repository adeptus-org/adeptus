import { Array as Arr, Boolean as Bool, Match, MutableRef, Option, Predicate } from "effect"
import type { ViewTools } from "../../web/View"
import { withLifetime } from "../../web/View"
import { voidTags } from "../Html"
import { childSlot, slotAttributes, type SlotOwner } from "../Markers"
import { isElement } from "../../web/Dom"
import type { Description, ElementDescription, Ref, TextDescription } from "./Template"

/**
 * Mounts a template's description over the DOM: the server's HTML for it, adopted as
 * it is, or new elements. Each update reconciles the same elements: kept by their key
 * (an outlet, a slot, a `key`, a region), by their place otherwise, with what the user
 * typed and the focus where they are. The DOM stays owned by its page until the outlet
 * aborts that page (`props.signal`).
 *
 * The DOM is the one place where `if` guards stay: each one is a check of the
 * document as it is (a node's kind, an attribute the server left), said where it is read.
 */

const elementOf = (node: Option.Option<Node>): Option.Option<HTMLElement> =>
  Option.filter(node, (one): one is HTMLElement => isElement(one))

const isText = (node: Node): node is Text => node.nodeType === 3
const isInput = (element: HTMLElement): element is HTMLInputElement => element.localName === "input"

/** The attributes that name an element to the router: such an element is only ever
 * reused for the same name, never for an ordinary sibling of the same tag. */
const keys = [slotAttributes.outlet, slotAttributes.frame, "data-router-key", "data-router-region"] as const

const domKey = (node: Node): Option.Option<string> =>
  Option.flatMap(elementOf(Option.some(node)), (element) =>
    Arr.findFirst(keys, (name) => element.hasAttribute(name)).pipe(
      Option.map((name) => name + ":" + element.getAttribute(name)),
    ))

const templateKey = (node: Description): Option.Option<string> =>
  Match.valueTags(node, {
    Text: () => Option.none(),
    Element: (element) =>
      Option.map(Arr.findFirst(keys, (name) => Object.hasOwn(element.attributes, name)), (name) => name + ":" + element.attributes[name]),
  })

/** Controls whose identity is their name, type and form: one of another is never reused. */
const controls: ReadonlySet<string> = new Set(["input", "select", "textarea", "button"])

const attribute = (element: Option.Option<Element>, name: string): Option.Option<string> =>
  Option.flatMap(element, (one) => Option.fromNullishOr(one.getAttribute(name)))

const said = (description: ElementDescription, name: string): Option.Option<string> =>
  Option.fromNullishOr(description.attributes[name])

export interface Mounted {
  readonly root: Node
  readonly update: (next: ElementDescription, changedInputs: boolean) => void
}

/** A template's DOM: adopted from `existing`, or made, and kept up to date. */
export function mountDescription(props: ViewTools & SlotOwner, existing: Option.Option<Element>, initial: ElementDescription): Mounted {
  const { document, signal } = props
  const render = attribute(existing, "data-router-render")
  const slot = props[childSlot]
  let owner: HTMLElement | undefined
  const previous = new WeakMap<Node, Description>()
  const bindings = new Map<HTMLElement, AbortController>()
  const queued: Array<() => void> = []
  /** Regions the server still owns: their HTML may arrive before their data. */
  const pending = new Set<Element>()
  const knownChildren = new WeakMap<Element, ReadonlyArray<Node>>()

  const previousElement = (element: Node): Option.Option<ElementDescription> =>
    Option.filter(Option.fromNullishOr(previous.get(element)), (old): old is ElementDescription => old._tag === "Element")

  const retire = (node: Node): void => {
    for (const element of Option.toArray(elementOf(Option.some(node)))) {
      for (const child of knownChildren.get(element) ?? []) retire(child)
      for (const old of Option.toArray(previousElement(element))) {
        for (const [event, handler] of Object.entries(old.on)) element.removeEventListener(event, handler)
      }
      bindings.get(element)?.abort()
      bindings.delete(element)
      previous.delete(element)
      knownChildren.delete(element)
      if (pending.delete(element)) element.removeAttribute("data-router-render")
    }
  }

  const text = (at: Option.Option<Node>, next: TextDescription): Text => {
    const node = Option.getOrElse(Option.filter(at, isText), () => document.createTextNode(next.text))
    if (node.data !== next.text) node.data = next.text
    previous.set(node, next)
    return node
  }

  /** The element to reconcile: the one there, if it is the same kind of element. */
  const elementFor = (at: Option.Option<Node>, next: ElementDescription): HTMLElement => {
    const candidate = elementOf(at)
    const same = (name: string) => Option.getOrNull(attribute(candidate, name)) === Option.getOrNull(said(next, name))
    const sameControl = !controls.has(next.tag) || ["name", "type", "form"].every(same)
    return Option.getOrElse(
      Option.filter(candidate, (element) => element.localName === next.tag && sameControl && same("data-router-region")),
      () => document.createElement(next.tag),
    )
  }

  const element = (at: Option.Option<Node>, next: ElementDescription): HTMLElement => {
    const element = elementFor(at, next)
    const old = previousElement(element)
    const state = said(next, "data-router-state")
    const loading = Option.contains(state, "Loading")
    // A region still loading in the render that wrote this document: the server may
    // insert its HTML before the router adopts its data.
    if (Option.isNone(old) && loading && Option.isSome(render) && Option.contains(attribute(Option.some(element), "data-router-render"), render.value)) {
      pending.add(element)
    }
    // Patched by the server already: those nodes stay until a Ready or Failed description binds them.
    if (pending.has(element) && loading && !Option.contains(attribute(Option.some(element), "data-router-state"), "Loading")) return element
    if (Option.isSome(state) && !loading) {
      pending.delete(element)
      element.removeAttribute("data-router-render")
    }
    const names = Option.match(old, { onNone: () => element.getAttributeNames(), onSome: (was) => Object.keys(was.attributes) })
    for (const name of names.filter((one) => !Object.hasOwn(next.attributes, one))) element.removeAttribute(name)
    for (const [name, value] of Object.entries(next.attributes)) {
      // Only a still-pending server-owned region may receive an incoming server patch.
      if (name === "data-router-render" && !pending.has(element)) continue
      const serverSetsState = Option.isSome(state) && (name === "data-router-state" || name === "data-state")
      const changed = !Option.exists(old, (was) => was.attributes[name] === value)
      if ((serverSetsState || changed) && element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
    // The first pass keeps what was typed before hydration. A later change of the
    // declared value is a new value, even over a control the user has edited.
    for (const was of Option.toArray(old)) {
      for (const input of Option.toArray(Option.liftPredicate(element, isInput))) {
        if (was.attributes.value !== next.attributes.value && input.type !== "file") input.value = next.attributes.value ?? ""
        if (was.attributes.checked !== next.attributes.checked) input.checked = Object.hasOwn(next.attributes, "checked")
      }
    }
    previous.set(element, next)
    // The outlet will put its child in the first matching element. Keep that same
    // element's children through updates; other marks belong to this template.
    if (owner === undefined && slot !== undefined && !voidTags.has(next.tag) && Object.hasOwn(next.attributes, slotAttributes[slot])) owner = element
    const sameChildren = Option.exists(old, (was) => was.children === next.children || (was.children.length === 0 && next.children.length === 0))
    if (owner !== element && !sameChildren) placeChildren(element, next.children)
    bindRef(element, Option.flatMap(old, (was) => was.ref), next.ref)
    const oldOn = Option.match(old, { onNone: () => ({}), onSome: (was) => was.on })
    for (const [name, handler] of Object.entries(oldOn).filter(([event, was]) => was !== next.on[event])) element.removeEventListener(name, handler)
    for (const [name, handler] of Object.entries(next.on).filter(([event, now]) => now !== Reflect.get(oldOn, event))) element.addEventListener(name, handler)
    return element
  }

  /** A ref that changed ends the one before, and runs once the element is placed. */
  const bindRef = (element: HTMLElement, was: Option.Option<Ref>, next: Option.Option<Ref>) => {
    if (Option.getOrNull(was) === Option.getOrNull(next)) return
    bindings.get(element)?.abort()
    bindings.delete(element)
    for (const ref of Option.toArray(next)) {
      const lifetime = new AbortController()
      bindings.set(element, lifetime)
      queued.push(() => {
        if (lifetime.signal.aborted) return
        const tools = Option.match(Option.fromNullishOr(props[withLifetime]), {
          onNone: () => props,
          onSome: (scoped) => scoped(lifetime.signal),
        })
        ref(element, tools, lifetime.signal)
      })
    }
  }

  const reconcile = (at: Option.Option<Node>, next: Description): Node =>
    Match.valueTags(next, {
      Text: (described): Node => text(at, described),
      Element: (described): Node => element(at, described),
    })

  /** Puts the wanted children in place, reusing keyed ones wherever they are and the
   * rest where they stand; what is left over goes. */
  function placeChildren(parent: HTMLElement, wanted: ReadonlyArray<Description>) {
    // If the server patched this region while the client was running, release the detached fallback.
    for (const node of (knownChildren.get(parent) ?? []).filter((one) => one.parentNode !== parent)) retire(node)
    // A view can have several matching outlet marks. Adopt those nodes in document
    // order so the first marker keeps the child view the server placed in it.
    const keyed = Map.groupBy(Array.from(parent.childNodes), child => Option.getOrUndefined(domKey(child)))
    const cursor = MutableRef.make(Option.fromNullishOr(parent.firstChild))
    for (const child of wanted) {
      const key = templateKey(child)
      const candidate = Option.match(key, {
        onSome: (name) => Option.fromNullishOr(keyed.get(name)?.shift()),
        onNone: () => Option.filter(MutableRef.get(cursor), (node) => Option.isNone(domKey(node))),
      })
      const node = reconcile(candidate, child)
      const at = Option.getOrNull(MutableRef.get(cursor))
      if (node !== at) {
        if (node.parentNode === parent && node.contains(document.activeElement)) {
          // Keep the focused row connected even in browsers without Element.moveBefore.
          for (const sibling of siblingsBefore(at, node)) parent.insertBefore(sibling, node.nextSibling)
        } else parent.insertBefore(node, at)
      }
      MutableRef.set(cursor, Option.fromNullishOr(node.nextSibling))
    }
    for (const removed of siblingsFrom(Option.getOrNull(MutableRef.get(cursor)))) {
      retire(removed)
      removed.remove()
    }
    knownChildren.set(parent, Array.from(parent.childNodes))
  }

  const flush = () => { for (const ref of queued.splice(0)) ref() }
  const root = MutableRef.make<Node>(reconcile(existing, initial))
  const releasePending = () => {
    for (const element of pending) element.removeAttribute("data-router-render")
    pending.clear()
  }
  const dispose = () => {
    releasePending()
    for (const lifetime of bindings.values()) lifetime.abort()
    bindings.clear()
    retire(MutableRef.get(root))
  }
  signal.addEventListener("abort", dispose, { once: true })
  flush()
  return {
    root: MutableRef.get(root),
    update(next, changedInputs) {
      // The resource arguments can depend on data and search. Late HTML belongs to the prior inputs.
      Bool.match(changedInputs, { onTrue: releasePending, onFalse: () => undefined })
      const was = MutableRef.get(root)
      const updated = reconcile(Option.some(was), next)
      if (updated !== was) {
        was.parentNode?.replaceChild(updated, was)
        retire(was)
        MutableRef.set(root, updated)
      }
      flush()
    },
  }
}

/** The nodes from `from` up to `to`, `to` left out: what moves after a focused row. */
const siblingsBefore = (from: ChildNode | null, to: Node): ReadonlyArray<ChildNode> =>
  Arr.takeWhile(siblingsFrom(from), (node) => node !== to)

/** `from` and every sibling after it, read before any of them moves. */
const siblingsFrom = (from: ChildNode | null): ReadonlyArray<ChildNode> =>
  Arr.unfold(Option.fromNullishOr(from), (at) => Option.map(at, (node) => [node, Option.fromNullishOr(node.nextSibling)] as const))

export const isDescription = (value: unknown): value is Description =>
  Predicate.isTagged(value, "Text") || Predicate.isTagged(value, "Element")
