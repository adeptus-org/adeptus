import type { Description, ElementDescription } from "./Template"
import type { ViewTools } from "../../web/View"
import { withLifetime } from "../../web/View"

const elementOf = (node: Node | null): HTMLElement | null =>
  node?.nodeType === 1 ? node as HTMLElement : null
// The router owns the children in a slot. An ordinary sibling inserted before it must
// never reuse that element, even when both are the same HTML tag.
const keys = ["data-router-outlet", "data-router-slot", "data-router-key", "data-router-region"] as const
const domKey = (node: Node) => {
  const element = elementOf(node)
  if (element) for (const name of keys) if (element.hasAttribute(name)) return name + ":" + element.getAttribute(name)
  return null
}
const templateKey = (node: Description) => {
  if (typeof node !== "string") for (const name of keys) if (Object.hasOwn(node.attributes, name)) return name + ":" + node.attributes[name]
  return null
}

/** A template's DOM stays owned by its page until the outlet aborts that page. */
export function mountDescription(props: ViewTools, existingRoot: Element | undefined, initial: ElementDescription) {
  const { document, signal } = props
  const render = existingRoot?.getAttribute("data-router-render") ?? ""
  const previous = new WeakMap<Node, Description>()
  const bindings = new Map<HTMLElement, AbortController>()
  const queued: Array<() => void> = []
  const pending = new Set<Element>()
  const knownChildren = new WeakMap<Element, readonly Node[]>()

  const retire = (node: Node) => {
    const element = elementOf(node)
    if (!element) return
    for (const child of knownChildren.get(element) ?? []) retire(child)
    const old = previous.get(element)
    if (old && typeof old !== "string") {
      for (const [event, handler] of Object.entries(old.on ?? {})) element.removeEventListener(event, handler)
    }
    bindings.get(element)?.abort()
    bindings.delete(element)
    previous.delete(element)
    knownChildren.delete(element)
    if (pending.delete(element)) element.removeAttribute("data-router-render")
  }

  const reconcile = (at: Node | null, next: Description): Node => {
    if (typeof next === "string") {
      const text = at?.nodeType === 3 ? at as Text : document.createTextNode(next)
      if (previous.get(text) !== next && text.data !== next) text.data = next
      previous.set(text, next)
      return text
    }
    const { attributes, children } = next
    const candidate = elementOf(at)
    const sameControl = !["input", "select", "textarea", "button"].includes(next.tag) || ["name", "type", "form"].every(
      name => candidate?.getAttribute(name) === (attributes[name] ?? null))
    const sameRegion = candidate?.getAttribute("data-router-region") === (attributes["data-router-region"] ?? null)
    const element = candidate?.localName === next.tag && sameControl && sameRegion ? candidate : document.createElement(next.tag)
    const old = previous.get(element) as ElementDescription | undefined
    const first = old === undefined
    const state = attributes["data-router-state"]
    if (first && state === "Loading" && render && element.getAttribute("data-router-render") === render) pending.add(element)

    // The server may have inserted this region's HTML just before the router adopts its data.
    // Leave those nodes in place until a matching Ready/Failed description can bind them.
    if (pending.has(element) && state === "Loading" && element.getAttribute("data-router-state") !== "Loading") return element
    if (state && state !== "Loading") {
      pending.delete(element)
      element.removeAttribute("data-router-render")
    }

    for (const name of old ? Object.keys(old.attributes) : element.getAttributeNames()) {
      if (!(name in attributes)) element.removeAttribute(name)
    }
    for (const [name, value] of Object.entries(attributes)) {
      // Only a still-pending server-owned region may receive an incoming server patch.
      if (name === "data-router-render" && !pending.has(element)) continue
      const serverSetsState = state && (name === "data-router-state" || name === "data-state")
      if ((serverSetsState || old?.attributes[name] !== value) && element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
    // The initial pass keeps pre-hydration edits. A subsequent change to the declared
    // value is a new committed value, including when an edited control has become dirty.
    if (old && element.localName === "input") {
      const input = element as HTMLInputElement
      if (old.attributes.value !== attributes.value && input.type !== "file") input.value = attributes.value ?? ""
      if (old.attributes.checked !== attributes.checked) input.checked = attributes.checked !== undefined
    }
    previous.set(element, next)
    const outletOwned = Object.hasOwn(attributes, "data-router-outlet") || Object.hasOwn(attributes, "data-router-slot")
    if (!outletOwned && old?.children !== children && (!old || old.children.length || children.length)) placeChildren(element, children)
    if (next.ref !== old?.ref) {
      bindings.get(element)?.abort()
      bindings.delete(element)
      if (next.ref) {
        const lifetime = new AbortController()
        bindings.set(element, lifetime)
        queued.push(() => {
          if (!lifetime.signal.aborted) next.ref!(element, props[withLifetime]?.(lifetime.signal) ?? props, lifetime.signal)
        })
      }
    }
    for (const [name, oldHandler] of Object.entries(old?.on ?? {})) {
      if (oldHandler !== next.on?.[name]) element.removeEventListener(name, oldHandler)
    }
    for (const [name, handler] of Object.entries(next.on ?? {})) {
      if (handler !== old?.on?.[name]) element.addEventListener(name, handler)
    }
    return element
  }

  function placeChildren(parent: HTMLElement, wanted: readonly Description[]) {
    // If the server patched this region while the client was running, release the detached fallback.
    for (const node of knownChildren.get(parent) ?? []) if (node.parentNode !== parent) retire(node)
    const keyed = new Map<string, Node>()
    if (wanted.some(child => templateKey(child) !== null)) {
      for (const child of parent.childNodes) {
        const key = domKey(child)
        if (key !== null) keyed.set(key, child)
      }
    }
    let cursor: ChildNode | null = parent.firstChild
    for (const child of wanted) {
      const key = templateKey(child)
      const candidate = key !== null ? keyed.get(key) ?? null : cursor && domKey(cursor) === null ? cursor : null
      const node = reconcile(candidate, child)
      if (node !== cursor) {
        if (node.parentNode === parent && node.contains(document.activeElement)) {
          // Keep the focused row connected even in browsers without Element.moveBefore.
          while (cursor && cursor !== node) {
            const sibling: ChildNode = cursor
            cursor = sibling.nextSibling
            parent.insertBefore(sibling, node.nextSibling)
          }
        } else parent.insertBefore(node, cursor)
      }
      if (key !== null) keyed.delete(key)
      cursor = node.nextSibling
    }
    while (cursor) {
      const removed = cursor
      cursor = cursor.nextSibling
      retire(removed)
      removed.remove()
    }
    knownChildren.set(parent, Array.from(parent.childNodes))
  }

  const flush = () => { for (const ref of queued.splice(0)) ref() }
  let root = reconcile(existingRoot ?? null, initial)
  const releasePending = () => {
    for (const element of pending) element.removeAttribute("data-router-render")
    pending.clear()
  }
  const dispose = () => {
    releasePending()
    for (const lifetime of bindings.values()) lifetime.abort()
    bindings.clear()
    retire(root)
  }
  signal.addEventListener("abort", dispose, { once: true })
  flush()
  return {
    root,
    update(next: ElementDescription, changedInputs: boolean) {
      // The resource arguments can depend on data and search. Late HTML belongs to the prior inputs.
      if (changedInputs) releasePending()
      const updated = reconcile(root, next)
      if (updated !== root) {
        root.parentNode?.replaceChild(updated, root)
        retire(root)
        root = updated
      }
      flush()
    },
  }
}
