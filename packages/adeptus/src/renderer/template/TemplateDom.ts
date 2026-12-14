import { Array as Arr, Boolean as Bool, type Context, Effect, Fiber, Match, MutableRef, Option, Predicate, Result } from "effect"
import { aborted } from "../../core/effect/signals"
import { constVoid } from "effect/Function"
import type { ViewTools } from "../../dom/DomView"
import { whenPlaced, withLifetime } from "../view/View"
import { voidTags } from "../Html"
import { childSlot, slotAttributes, type SlotOwner } from "../Markers"
import { isElement } from "../Nodes"
import { sameRef } from "./Description"
import type { Description, ElementDescription, Handler, Live, Ref, TextDescription } from "./Description"
import { identityOf, inspectionIdentity, sameDefinition, type Position, type Prior } from "./Identity"
import { liveElements } from "./LiveElements"
import { staying } from "./Moves"
import { inspectionIn } from "../../dom/Inspection"
import { componentDescriptionMeta, regionDescriptionMeta, templateDescriptionMeta } from "./Inspect"
import type { RegionOverrideMode } from "../../core/inspector/Inspector"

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

const SVG_NS = "http://www.w3.org/2000/svg"
const elementOf = (node: Option.Option<Node>): Option.Option<Element> =>
  Option.filter(node, isElement)

const isText = (node: Node): node is Text => node.nodeType === 3

/** Runs `act` when `holds`: a change of the document made only where a check of it allows. */
const onlyIf = (holds: boolean, act: () => void): void => Bool.match(holds, { onTrue: act, onFalse: constVoid })
/** What a handler returned, when it is an Effect to run. */
const runs = (said: ReturnType<Handler>): said is Effect.Effect<unknown> => Effect.isEffect(said)
const isInput = (element: Element): element is HTMLInputElement => element.localName === "input" && element.namespaceURI !== SVG_NS
const isTextarea = (element: Element): element is HTMLTextAreaElement => element.localName === "textarea" && element.namespaceURI !== SVG_NS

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
  readonly prior: () => Prior | undefined
  readonly update: (next: ElementDescription, changedInputs: boolean) => void
}

/** A template's DOM: adopted from `existing`, or made, and kept up to date. */
export function mountDescription(props: ViewTools & SlotOwner, existing: Option.Option<Element>, initial: ElementDescription): Mounted {
  const inspection = inspectionIn(props.services)
  const { document, signal } = props
  const render = attribute(existing, "data-router-render")
  const slot = props[childSlot]
  /** The element the outlet puts its child in: the first that carries the slot's mark. */
  const owner = MutableRef.make(Option.none<Element>())
  const previous = new WeakMap<Node, Description>()
  // Stateless views can skip looking up the previous tree altogether.
  const localRoots = new Set<Element>()
  const bindings = new Map<Element, AbortController>()
  const refFibers = new WeakMap<Element, Fiber.Fiber<unknown, unknown>>()
  const queued: Array<() => void> = []
  /** Regions the server still owns: their HTML may arrive before their data. */
  const pending = new Set<Element>()
  const knownChildren = new WeakMap<Element, ReadonlyArray<Node>>()
  const regionOverrides = new Map<Element, RegionOverrideMode>()

  /** A handler as the DOM hears it: what it returns, if an Effect, is run for as long
   * as the view is on screen. The same listener for the same handler, so a handler
   * kept across a drawing is neither removed nor added. */
  const heard = new WeakMap<Handler, (event: Event) => void>()
  const listenerOf = (handler: Handler): (event: Event) => void =>
    Option.getOrElse(Option.fromNullishOr(heard.get(handler)), () => {
      const listener = (event: Event) => {
        for (const effect of Option.toArray(Option.liftPredicate(handler(event), runs))) props.run(effect)
      }
      heard.set(handler, listener)
      return listener
    })

  /** Draws a component again by itself: its own element, and what is under it. */
  const drawAgain = (element: Element, live: Live) => {
    inspection?.recordComponentRedraw(element)
    const next = Result.getOrThrow(live.again(priorOf(element)))
    // A component can also be the template's root. A local redraw replaces
    // only the component description, preserving its enclosing template.
    if (inspection && !templateDescriptionMeta.has(next)) {
      const prior = Option.getOrUndefined(previousElement(element))
      const template = prior && templateDescriptionMeta.get(prior)
      if (template) templateDescriptionMeta.set(next, template)
    }
    const updated = reconcile(Option.some(element), next)
    // Another element altogether (its tag changed): it takes the place of the one before.
    onlyIf(updated !== element, () => {
      const parent = Option.fromNullishOr(element.parentElement)
      element.replaceWith(updated)
      retire(element)
      for (const holder of Option.toArray(parent)) knownChildren.set(holder, Array.from(holder.childNodes))
      onlyIf(MutableRef.get(root) === element, () => MutableRef.set(root, updated))
    })
  }
  /** The components of this template that follow refs: each drawn again by itself. */
  const live = liveElements<Element>({
    within: (outer, inner) => outer.contains(inner),
    follow: (component, changed, until) => { for (const follow of component.follows) follow(props, changed, until) },
    draw: drawAgain,
    drawn: () => flush(),
    failed: (error) => props.run(Effect.logError("A component that follows refs could not be drawn again", error)),
  })

  const previousElement = (element: Node): Option.Option<ElementDescription> =>
    Option.filter(Option.fromNullishOr(previous.get(element)), (old): old is ElementDescription => old._tag === "Element")

  // Resolve a state owner from the last committed DOM, including any local
  // redraws. Index siblings once, only when a child actually needs a lookup.
  const priorOf = (node: Node): Prior | undefined => {
    if (localRoots.size === 0) return undefined
    const seen = previous.get(node)
    if (seen?._tag !== "Element" || !isElement(node)) return undefined
    let positions: Map<Position, Node> | undefined
    return {
      node: seen,
      child: (slot) => {
        if (!positions) {
          positions = new Map()
          for (const child of knownChildren.get(node) ?? []) {
            const was = previous.get(child)
            const identity = was?._tag === "Element" && identityOf(was)
            if (identity) positions.set(identity.position, child)
          }
        }
        const child = positions.get(slot)
        return child && priorOf(child)
      },
    }
  }

  const releaseBinding = (element: Element) => {
    const active = bindings.get(element)
    if (active === undefined) return
    bindings.delete(element)
    inspection?.recordRefChange()
    active.abort()
  }

  const retire = (node: Node): void => {
    for (const element of Option.toArray(elementOf(Option.some(node)))) {
      for (const child of knownChildren.get(element) ?? []) retire(child)
      for (const old of Option.toArray(previousElement(element))) {
        for (const [event, handler] of Object.entries(old.on)) {
          element.removeEventListener(event, listenerOf(handler))
          inspection?.recordListenerChange()
        }
      }
      releaseBinding(element)
      live.follow(element, Option.none())
      regionOverrides.delete(element)
      inspection?.unregisterElement(element)
      localRoots.delete(element)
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

  /** The element to reconcile: the one there, if it is the same kind and namespace. */
  const elementFor = (at: Option.Option<Node>, next: ElementDescription): Element => {
    const candidate = elementOf(at)
    const same = (name: string) => Option.getOrNull(attribute(candidate, name)) === Option.getOrNull(said(next, name))
    const sameControl = !controls.has(next.tag) || ["name", "type", "form"].every(same)
    const sameNs = (el: Element) => (next.ns === "svg") === (el.namespaceURI === SVG_NS)
    return Option.getOrElse(
      Option.filter(candidate, (element) => element.localName === next.tag && sameNs(element) && sameControl &&
        same("data-router-region") && same("data-router-key") &&
        !Option.exists(previousElement(element), old => !sameDefinition(old, next))),
      () => next.ns === "svg" ? document.createElementNS(SVG_NS, next.tag) : document.createElement(next.tag),
    )
  }

  const element = (at: Option.Option<Node>, next: ElementDescription): Element => {
    const element = elementFor(at, next)
    if (next.preserveChildren === true) return element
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
  const patch = (element: Element, old: Option.Option<ElementDescription>, next: ElementDescription, state: Option.Option<string>, loading: boolean): Element => {
    inspection?.recordPatch()
    onlyIf(Option.isSome(state) && !loading, () => {
      pending.delete(element)
      element.removeAttribute("data-router-render")
    })
    const names = Option.match(old, { onNone: () => element.getAttributeNames(), onSome: (was) => Object.keys(was.attributes) })
    // Preserve user-toggled `open` on <details>/<dialog> during hydration when the template does not declare it.
    const preserveOpen = Option.isNone(old) && (element.localName === "details" || element.localName === "dialog")
    for (const name of names.filter((one) => !Object.hasOwn(next.attributes, one) && !(preserveOpen && one === "open"))) element.removeAttribute(name)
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
    if (identityOf(next)?.token) localRoots.add(element)
    previous.set(element, next)
    // The outlet will put its child in the first matching element. Keep that same
    // element's children through updates; other marks belong to this template.
    const marked = Option.exists(Option.fromNullishOr(slot), (slot) => !voidTags.has(next.tag) && Object.hasOwn(next.attributes, slotAttributes[slot]))
    onlyIf(Option.isNone(MutableRef.get(owner)) && marked, () => MutableRef.set(owner, Option.some(element)))
    const sameChildren = Option.exists(old, (was) => was.children === next.children || (was.children.length === 0 && next.children.length === 0))
    onlyIf(!Option.exists(MutableRef.get(owner), (marked) => marked === element) && !sameChildren, () => placeChildren(element, next.children))
    // Child text initializes the field. After a user edit it only updates the
    // default, so synchronize a changed declaration without moving the caret.
    if (next.textareaValue !== undefined && Option.isSome(old) && old.value.textareaValue !== next.textareaValue &&
      isTextarea(element) && element.value !== next.textareaValue) {
      element.value = next.textareaValue
    }
    for (const ref of Option.toArray(next.ref)) {
      const commit = ref.commit
      if (commit) queued.push(() => onlyIf(!signal.aborted && previous.get(element) === next, () => commit(element)))
    }
    bindRef(element, Option.flatMap(old, (was) => was.ref), next.ref)
    // What its component follows now: the description it was just brought to says how
    // it is described again.
    onlyIf(next.live !== undefined || live.has(element), () => live.follow(element, Option.fromNullishOr(next.live)))
    const oldOn = Option.match(old, { onNone: () => ({}), onSome: (was) => was.on })
    for (const [name, handler] of Object.entries(oldOn)) {
      if (handler === next.on[name]) continue
      element.removeEventListener(name, listenerOf(handler))
      inspection?.recordListenerChange()
    }
    for (const [name, handler] of Object.entries(next.on)) {
      if (handler === Reflect.get(oldOn, name)) continue
      element.addEventListener(name, listenerOf(handler))
      inspection?.recordListenerChange()
    }
    if (inspection) {
      Option.match(Option.fromUndefinedOr(componentDescriptionMeta.get(next)), {
        onNone: () => inspection.unregisterComponent(element),
        onSome: (meta) => {
          const current = () => Option.exists(previousElement(element),
            (description) => componentDescriptionMeta.get(description)?.getProps === meta.getProps)
          inspection.registerComponent(element, {
            name: meta.name,
            identity: inspectionIdentity(next),
            uses: meta.uses,
            getProps: meta.getProps,
            getOriginalProps: meta.getOriginalProps,
            hasPropOverride: meta.hasPropOverride,
            setProps: meta.setProps,
            resetProps: meta.resetProps,
            getFollows: meta.getFollows,
            setFollow: (name, value) => current() ? meta.setFollow(name, value) : Effect.void,
            redraw: () => {
              if (!current()) return
              drawAgain(element, { follows: [], again: meta.again })
              flush()
            },
          })
        },
      })
      Option.match(Option.fromUndefinedOr(templateDescriptionMeta.get(next)), {
        onNone: () => inspection.unregisterTemplate(element),
        onSome: (meta) => {
          inspection.registerTemplate(element, {
            routeId: meta.routeId,
            getData: meta.getData,
            getOriginalData: meta.getOriginalData,
            hasDataOverride: meta.hasDataOverride,
            setData: meta.setData,
            resetData: meta.resetData,
            getParams: meta.getParams,
            getSearch: meta.getSearch,
            redraw: () => {
              if (!Option.exists(previousElement(element), (description) => templateDescriptionMeta.get(description)?.getData === meta.getData)) return
              drawAgain(element, { follows: [], again: meta.again })
              flush()
            },
          })
        },
      })
      Option.match(next.ref, {
        onNone: () => inspection.unregisterRef(element),
        onSome: (bound) => {
          const isActive = (): boolean => bindings.has(element) && Option.isSome(inspection.getRefById(handle.id)) &&
            Option.exists(previousElement(element), (description) => sameRef(next.ref, description.ref))
          const handle = inspection.registerRef(element, {
            capture: bound.capture,
            isActive,
            remount: () => {
              if (!isActive()) return
              bindRef(element, Option.none(), Option.some(bound))
              flush()
            },
          })
        },
      })
      Option.match(Option.fromUndefinedOr(regionDescriptionMeta.get(next)), {
        onNone: () => {
          inspection.unregisterRegion(element)
          regionOverrides.delete(element)
        },
        onSome: (meta) => {
          const applyMode = (mode: RegionOverrideMode) => {
            if (!Option.exists(previousElement(element), (description) => regionDescriptionMeta.get(description) === meta)) return
            Bool.match(mode === "live", {
              onTrue: () => { regionOverrides.delete(element) },
              onFalse: () => { regionOverrides.set(element, mode) },
            })
            Result.match(meta.renderMode(mode), {
              onFailure: () => {},
              onSuccess: ({ stateTag, children }) => {
                element.setAttribute("data-router-state", stateTag)
                element.setAttribute("data-state", stateTag.toLowerCase())
                placeChildren(element, children)
                flush()
              },
            })
          }
          inspection.registerRegion(element, {
            regionId: meta.regionId,
            name: meta.name,
            getRealState: () => meta.realState,
            getOverride: () => regionOverrides.get(element) ?? "live",
            setOverride: applyMode,
          })
          const activeOverride = regionOverrides.get(element)
          if (activeOverride !== undefined && activeOverride !== "live") {
            applyMode(activeOverride)
          }
        },
      })
    }
    return element
  }

  /** A ref whose definition or capture changed ends the one before and mounts once placed. */
  const bindRef = (element: Element, was: Option.Option<Ref>, next: Option.Option<Ref>) => {
    onlyIf(!sameRef(was, next), () => {
      releaseBinding(element)
      for (const ref of Option.toArray(next)) {
        const lifetime = new AbortController()
        bindings.set(element, lifetime)
        // Count binding changes in the synchronous draw, even if this ref
        // must wait for an older scope's asynchronous release before running.
        inspection?.recordRefChange()
        queued.push(() => onlyIf(!lifetime.signal.aborted, () => {
          const tools = Option.match(Option.fromNullishOr(props[withLifetime]), {
            onNone: () => props,
            onSome: (scoped) => scoped(lifetime.signal),
          })
          // The outlet supervises this whole fiber, including asynchronous releases.
          // A quick A -> B -> C must still wait for A if B ends before mounting.
          tools.run(Effect.gen(function*() {
            const before = refFibers.get(element)
            const fiber = yield* Effect.fiber
            refFibers.set(element, fiber)
            fiber.addObserver(() => {
              if (refFibers.get(element) === fiber) refFibers.delete(element)
            })
            if (before !== undefined) yield* Effect.uninterruptible(Fiber.await(before))
            if (lifetime.signal.aborted) return
            // ClientNeeds is checked by WebRouter for this level before the
            // description erases its specific ref and the level's context.
            const services = props.services as Context.Context<unknown>
            yield* Effect.scoped(Effect.andThen(
              Effect.provide(ref.run(element, tools, lifetime.signal), services),
              aborted(lifetime.signal),
            ))
          }))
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
   * rest where they stand; what is left over goes. Of those reused, the longest run
   * already in order stays put and only the others move (`staying`). */
  function placeChildren(parent: Element, wanted: ReadonlyArray<Description>) {
    // If the server patched this region while the client was running, release the detached fallback.
    for (const node of (knownChildren.get(parent) ?? []).filter((one) => one.parentNode !== parent)) retire(node)
    const was = Array.from(parent.childNodes)
    const found = matchChildren(was, wanted)
    const placed = wanted.map((child, i) => reconcile(Option.fromNullishOr(found[i]), child))
    const kept = new Set<Node>(placed)
    for (const removed of was.filter((node) => !kept.has(node))) {
      retire(removed)
      removed.remove()
    }
    arrange(parent, was, placed)
    knownChildren.set(parent, Array.from(parent.childNodes))
  }

  /** The node each wanted child is brought to, if one is there: the one in its place
   * while the keys agree (the common case, in order), then the one of its key wherever
   * it is. Text, and server nodes before hydration, are taken where they stand. */
  const matchChildren = (was: ReadonlyArray<ChildNode>, wanted: ReadonlyArray<Description>): ReadonlyArray<ChildNode | undefined> => {
    const position = (child: Description) =>
      child._tag === "Element" ? identityOf(child)?.position : undefined
    const keyOf = (node: ChildNode) => {
      const old = previous.get(node)
      return old ? Option.getOrUndefined(templateKey(old)) ?? position(old) : Option.getOrUndefined(domKey(node))
    }
    const used = new Set<ChildNode>()
    /** The first node not taken yet, from the place reached in order. */
    let next = 0
    const here = (): ChildNode | undefined => {
      while (next < was.length && used.has(was[next] as ChildNode)) next++
      return was[next]
    }
    // Only index the remaining siblings after a mismatch. Multiple outlet marks
    // still match in document order.
    let remaining: Map<Position | undefined, Array<ChildNode>> | undefined
    const take = (node: ChildNode | undefined, at: ChildNode | undefined): ChildNode | undefined => {
      if (node === undefined) return undefined
      used.add(node)
      if (node === at) next++
      return node
    }
    return wanted.map((child) => {
      const at = here()
      if (at === undefined) return undefined
      if (child._tag === "Text") return take(isText(at) ? at : undefined, at)
      const explicit = Option.getOrUndefined(templateKey(child))
      const key = explicit ?? position(child)
      // Before hydration, only explicit keys are present on the server DOM.
      if (explicit === undefined && !previous.has(at) && Option.isNone(domKey(at))) return take(at, at)
      if (!remaining && keyOf(at) === key) return take(at, at)
      remaining ??= Map.groupBy(was.slice(next).filter((node) => !used.has(node)), keyOf)
      const same = remaining.get(key)
      while (same !== undefined && same.length > 0 && used.has(same[0] as ChildNode)) same.shift()
      return take(same?.shift(), at)
    })
  }

  /** Moves the placed children into their order, leaving the longest run of those that
   * already stand in it where they are. New ones go in where they belong. A focused row
   * stays connected (even in browsers without Element.moveBefore): the rest move around it. */
  const arrange = (parent: Element, was: ReadonlyArray<ChildNode>, placed: ReadonlyArray<Node>) => {
    const before = new Map<Node, number>(was.map((node, i) => [node, i]))
    const places = placed.map((node) => before.get(node) ?? -1)
    const focused = document.activeElement === null ? -1 : placed.findIndex((node, i) => places[i] !== -1 && node.contains(document.activeElement))
    const stays = staying(places, focused)
    let anchor: Node | null = null
    for (let i = placed.length - 1; i >= 0; i--) {
      const node = placed[i] as Node
      if (!stays.has(i)) parent.insertBefore(node, anchor)
      anchor = node
    }
  }

  const flush = () => { for (const ref of queued.splice(0)) ref() }
  const root = MutableRef.make<Node>(reconcile(existing, initial))
  const releasePending = () => {
    for (const element of pending) element.removeAttribute("data-router-render")
    pending.clear()
  }
  const dispose = () => {
    releasePending()
    for (const element of bindings.keys()) releaseBinding(element)
    live.end()
    retire(MutableRef.get(root))
  }
  signal.addEventListener("abort", dispose, { once: true })
  // Its refs run once it is in the document: what they measure and focus is there.
  Option.match(Option.fromNullishOr(props[whenPlaced]), { onNone: flush, onSome: (later) => later(flush) })
  return {
    get root() { return MutableRef.get(root) },
    prior: () => priorOf(MutableRef.get(root)),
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

export const isDescription = (value: unknown): value is Description =>
  Predicate.isTagged(value, "Text") || Predicate.isTagged(value, "Element")
