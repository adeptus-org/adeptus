import { Context, Layer, Option, Predicate } from "effect"

const isDocument = (value: unknown): value is Document => Predicate.hasProperty(value, "nodeType") && value.nodeType === 9

/**
 * The document the web draws in, and what its addresses are resolved against: the one
 * thing of the outlet and the transitions that differs between a browser, a server's
 * request and a test. They ask for it as a service, so none of them reads the global
 * scope, and which document it is gets decided once, where the app is put together.
 *
 * ```ts
 * Outlet.mount(router, root, views, options).pipe(Effect.provide(Dom.layer({ document, base: () => url })))
 * ```
 */
export class Dom extends Context.Service<Dom, {
  /** The document every view is handed (`ViewTools.document`), and the one the
   * transitions run in. */
  readonly document: Document
  /** What a view's addresses are resolved against, read each time it is used: a
   * browser's changes as it navigates. */
  readonly base: () => URL
}>()("effect-router/web/Dom") {
  /** A document given: a server's own for a request, a test's. */
  static readonly layer = (dom: Dom["Service"]): Layer.Layer<Dom> => Layer.succeed(Dom, dom)

  /** The page's own document, where there is one: none on a server. */
  static readonly page = (): Option.Option<Document> => {
    const found: unknown = Reflect.get(globalThis, "document")
    return Option.liftPredicate(found, isDocument)
  }
}

/** What the service holds: its own shape, derived from its tag. */
export type DomShape = Dom["Service"]

/** A node's kind, by `nodeType`: a test that reads no class of the global scope (the
 * document a server draws with is its own, and so are its classes). */
export const isElement = (node: unknown): node is Element => Predicate.hasProperty(node, "nodeType") && node.nodeType === 1
export const isParent = (node: Node): node is Element | DocumentFragment => node.nodeType === 1 || node.nodeType === 11
/** A form, and what submits one, by the element's name: no class of the global scope either. */
export const isForm = (element: Element): element is HTMLFormElement => element.localName === "form"
export const isSubmitter = (element: Element): element is HTMLButtonElement | HTMLInputElement =>
  element.localName === "button" || element.localName === "input"
/** What can hold the focus: an HTML or SVG element, by what it has. */
export const isFocusable = (element: Element): element is HTMLElement | SVGElement =>
  Predicate.hasProperty(element, "focus") && Predicate.isFunction(element.focus)
