import { Array as Arr, Boolean as Bool, Effect, Match, MutableRef, Option, Predicate, Result } from "effect"
import { constVoid } from "effect/Function"
import type { ViewTools } from "../../dom/DomView"
import { withLifetime } from "../view/View"
import { voidTags } from "../Html"
import { childSlot, slotAttributes, type SlotOwner } from "../Markers"
import { isElement } from "../Nodes"
import type { Description, ElementDescription, Handler, Live, Ref, TextDescription } from "./Description"

/**
 * Mounts a template's description over the DOM: the server's HTML for it, adopted as
 * it is, or new elements. Each update reconciles the same elements: kept by their key
 * (an outlet, a slot, a `key`, a region), by their place otherwise, with what the user
 * typed and the focus where they are. The DOM stays owned by its page until the outlet
 * aborts that page (`props.signal`).
 *
 * Each check of the document as it is (a node's kind, an attribute the server left) is
 * said as a filter over what it lets through, where it is read: `onlyIf`.
 */

const elementOf = (node: Option.Option<Node>): Option.Option<HTMLElement> =>
  Option.filter(node, (one): one is HTMLElement => isElement(one))

const isText = (node: Node): node is Text => node.nodeType === 3

/** Runs `act` when `holds`: a change of the document made only where a check of it allows. */
const onlyIf = (holds: boolean, act: () => void): void => Bool.match(holds, { onTrue: act, onFalse: constVoid })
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
  /** The element the outlet puts its child in: the first that carries the slot's mark. */
  const owner = MutableRef.make(Option.none<HTMLElement>())
  const previous = new WeakMap<Node, Description>()
  const bindings = new Map<HTMLElement, AbortController>()
  const queued: Array<() => void> = []
  /** Regions the server still owns: their HTML may arrive before their data. */
  const pending = new Set<Element>()
  const knownChildren = new WeakMap<Element, ReadonlyArray<Node>>()

  /** A handler as the DOM hears it: what it returns, if an Effect, is run for as long
   * as the view is on screen. The same listener for the same handler, so a handler
   * kept across a drawing is neither removed nor added. */
  const heard = new WeakMap<Handler, (event: Event) => void>()
  const listenerOf = (handler: Handler): (event: Event) => void => {
    const kept = heard.get(handler)
    if (kept) return kept
    const listener = (event: Event) => {
      const said = handler(event)
      if (Effect.isEffect(said)) props.run(said)
    }
    heard.set(handler, listener)
    return listener
  }

  // Components that follow refs ---------------------------------------------------

  /** Each component on screen that follows refs, by its element: what ends its
   * following, and how it is described again. */
  const lives = new Map<HTMLElement, { readonly lifetime: AbortController; readonly live: Live }>()
  /** Those whose refs changed since they were drawn, until the next drawing. */
  const changed = new Set<HTMLElement>()
  const waiting = MutableRef.make(false)

  /** Follows what an element's component follows, in place of what it followed before. */
  const followFor = (element: HTMLElement, live: Option.Option<Live>) => {
    lives.get(element)?.lifetime.abort()
    lives.delete(element)
    changed.delete(element)
    for (const component of Option.toArray(live)) {
      const lifetime = new AbortController()
      lives.set(element, { lifetime, live: component })
      for (const follow of component.follows) follow(props, () => drawLater(element), lifetime.signal)
    }
  }

  /** A ref of a component changed: it is drawn again once whatever changed it is
   * done, so several changes at once, or one that an outer and an inner component both
   * follow, draw each once. */
  const drawLater = (element: HTMLElement) => {
    changed.add(element)
    if (MutableRef.get(waiting)) return
    MutableRef.set(waiting, true)
    queueMicrotask(drawChanged)
  }

  const drawChanged = () => {
    MutableRef.set(waiting, false)
    const elements = Array.from(changed)
    changed.clear()
    if (signal.aborted) return
    // The outermost first: drawn again, it draws those inside it again too.
    const outermost = elements.filter((one) => !elements.some((other) => other !== one && other.contains(one)))
    try {
      for (const element of outermost) {
        for (const { live } of Option.toArray(Option.fromNullishOr(lives.get(element)))) drawAgain(element, live)
      }
      flush()
    } catch (error) {
      // No navigation is under way to take what a view throws: said to the app's Logger.
      props.run(Effect.logError("A component that follows refs could not be drawn again", error))
    }
  }

  /** Draws a component again by itself: its own element, and what is under it. */
  const drawAgain = (element: HTMLElement, live: Live) => {
    const updated = reconcile(Option.some(element), Result.getOrThrow(live.again()))
    // Another element altogether (its tag changed): it takes the place of the one before.
    onlyIf(updated !== element, () => {
      const parent = Option.fromNullishOr(element.parentElement)
      element.replaceWith(updated)
      retire(element)
      for (const holder of Option.toArray(parent)) knownChildren.set(holder, Array.from(holder.childNodes))
      onlyIf(MutableRef.get(root) === element, () => MutableRef.set(root, updated))
    })
  }

  const previousElement = (element: Node): Option.Option<ElementDescription> =>
    Option.filter(Option.fromNullishOr(previous.get(element)), (old): old is ElementDescription => old._tag === "Element")

  const retire = (node: Node): void => {
    for (const element of Option.toArray(elementOf(Option.some(node)))) {
      for (const child of knownChildren.get(element) ?? []) retire(child)
      for (const old of Option.toArray(previousElement(element))) {
        for (const [event, handler] of Object.entries(old.on)) element.removeEventListener(event, listenerOf(handler))
      }
      bindings.get(element)?.abort()
      bindings.delete(element)
      followFor(element, Option.none())
      previous.delete(element)
      knownChildren.delete(element)
      onlyIf(pending.delete(element), () => element.removeAttribute("data-router-render"))
    }
  }

  const text = (at: Option.Option<Node>, next: TextDescription): Text => {
    const node = Option.getOrElse(Option.filter(at, isText), () => document.createTextNode(next.text))
    onlyIf(node.data !== next.text, () => { node.data = next.text })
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
    const fromThisRender = Option.exists(render, (render) => Option.contains(attribute(Option.some(element), "data-router-render"), render))
    onlyIf(Option.isNone(old) && loading && fromThisRender, () => void pending.add(element))
    // Patched by the server already: those nodes stay until a Ready or Failed description binds them.
    const patchedByServer = pending.has(element) && loading && !Option.contains(attribute(Option.some(element), "data-router-state"), "Loading")
    return Bool.match(patchedByServer, { onTrue: () => element, onFalse: () => patch(element, old, next, state, loading) })
  }

  /** Brings `element` to `next`: its attributes, what the user typed, its children,
   * its ref and its listeners. */
  const patch = (element: HTMLElement, old: Option.Option<ElementDescription>, next: ElementDescription, state: Option.Option<string>, loading: boolean): HTMLElement => {
    onlyIf(Option.isSome(state) && !loading, () => {
      pending.delete(element)
      element.removeAttribute("data-router-render")
    })
    const names = Option.match(old, { onNone: () => element.getAttributeNames(), onSome: (was) => Object.keys(was.attributes) })
    for (const name of names.filter((one) => !Object.hasOwn(next.attributes, one))) element.removeAttribute(name)
    const written = Object.entries(next.attributes).filter(([name, value]) => {
      // Only a still-pending server-owned region may receive an incoming server patch.
      const allowed = name !== "data-router-render" || pending.has(element)
      const serverSetsState = Option.isSome(state) && (name === "data-router-state" || name === "data-state")
      const changed = !Option.exists(old, (was) => was.attributes[name] === value)
      return allowed && (serverSetsState || changed) && element.getAttribute(name) !== value
    })
    for (const [name, value] of written) element.setAttribute(name, value)
    // The first pass keeps what was typed before hydration. A later change of the
    // declared value is a new value, even over a control the user has edited.
    for (const was of Option.toArray(old)) {
      for (const input of Option.toArray(Option.liftPredicate(element, isInput))) {
        onlyIf(was.attributes.value !== next.attributes.value && input.type !== "file", () => { input.value = next.attributes.value ?? "" })
        onlyIf(was.attributes.checked !== next.attributes.checked, () => { input.checked = Object.hasOwn(next.attributes, "checked") })
      }
    }
    previous.set(element, next)
    // The outlet will put its child in the first matching element. Keep that same
    // element's children through updates; other marks belong to this template.
    const marked = Option.exists(Option.fromNullishOr(slot), (slot) => !voidTags.has(next.tag) && Object.hasOwn(next.attributes, slotAttributes[slot]))
    onlyIf(Option.isNone(MutableRef.get(owner)) && marked, () => MutableRef.set(owner, Option.some(element)))
    const sameChildren = Option.exists(old, (was) => was.children === next.children || (was.children.length === 0 && next.children.length === 0))
    onlyIf(!Option.exists(MutableRef.get(owner), (marked) => marked === element) && !sameChildren, () => placeChildren(element, next.children))
    bindRef(element, Option.flatMap(old, (was) => was.ref), next.ref)
    // What its component follows now: the description it was just brought to says how
    // it is described again.
    onlyIf(next.live !== undefined || lives.has(element), () => followFor(element, Option.fromNullishOr(next.live)))
    const oldOn = Option.match(old, { onNone: () => ({}), onSome: (was) => was.on })
    for (const [name, handler] of Object.entries(oldOn).filter(([event, was]) => was !== next.on[event])) element.removeEventListener(name, listenerOf(handler))
    for (const [name, handler] of Object.entries(next.on).filter(([event, now]) => now !== Reflect.get(oldOn, event))) element.addEventListener(name, listenerOf(handler))
    return element
  }

  /** A ref that changed ends the one before, and runs once the element is placed. */
  const bindRef = (element: HTMLElement, was: Option.Option<Ref>, next: Option.Option<Ref>) => {
    onlyIf(Option.getOrNull(was) !== Option.getOrNull(next), () => {
      bindings.get(element)?.abort()
      bindings.delete(element)
      for (const ref of Option.toArray(next)) {
        const lifetime = new AbortController()
        bindings.set(element, lifetime)
        queued.push(() => onlyIf(!lifetime.signal.aborted, () => {
          const tools = Option.match(Option.fromNullishOr(props[withLifetime]), {
            onNone: () => props,
            onSome: (scoped) => scoped(lifetime.signal),
          })
          ref(element, tools, lifetime.signal)
        }))
      }
    })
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
      // Keep a focused row connected (even in browsers without Element.moveBefore):
      // what stands before it moves after it instead.
      const focused = node.parentNode === parent && node.contains(document.activeElement)
      onlyIf(node !== at, () => Bool.match(focused, {
        onTrue: () => { for (const sibling of siblingsBefore(at, node)) parent.insertBefore(sibling, node.nextSibling) },
        onFalse: () => void parent.insertBefore(node, at),
      }))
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
    for (const { lifetime } of lives.values()) lifetime.abort()
    lives.clear()
    changed.clear()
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
      onlyIf(updated !== was, () => {
        was.parentNode?.replaceChild(updated, was)
        retire(was)
        MutableRef.set(root, updated)
      })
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
