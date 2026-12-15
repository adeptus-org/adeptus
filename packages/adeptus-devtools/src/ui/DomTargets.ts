import { Option } from "effect"

// A panel can belong to a different window. Check the node and namespace
// without relying on the global window's HTMLElement constructor.
const isHtmlElement = (target: EventTarget | null): target is HTMLElement =>
  target !== null &&
  "nodeType" in target &&
  target.nodeType === 1 &&
  "namespaceURI" in target &&
  target.namespaceURI === "http://www.w3.org/1999/xhtml"

export const htmlElement = (target: EventTarget | null): HTMLElement | undefined =>
  Option.getOrUndefined(Option.liftPredicate(target, isHtmlElement))

export const isSelect = (target: EventTarget | null): target is HTMLSelectElement =>
  isHtmlElement(target) && target.localName === "select"

export const isInput = (target: EventTarget | null): target is HTMLInputElement =>
  isHtmlElement(target) && target.localName === "input"
