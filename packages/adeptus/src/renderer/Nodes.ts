import { Predicate } from "effect"

/** A node's kind, by `nodeType`: a test that reads no class of the global scope (the
 * document a server draws with is its own, and so are its classes). */
export const isElement = (node: unknown): node is Element =>
  Predicate.hasProperty(node, "nodeType") && node.nodeType === 1
export const isParent = (node: Node): node is Element | DocumentFragment => node.nodeType === 1 || node.nodeType === 11
/** A form, and what submits one, by the element's name: no class of the global scope either. */
export const isForm = (element: Element): element is HTMLFormElement => element.localName === "form"
export const isSubmitter = (element: Element): element is HTMLButtonElement | HTMLInputElement =>
  element.localName === "button" || element.localName === "input"
/** What can hold the focus: an HTML or SVG element, by what it has. */
export const isFocusable = (element: Element): element is HTMLElement | SVGElement =>
  Predicate.hasProperty(element, "focus") && Predicate.isFunction(element.focus)
