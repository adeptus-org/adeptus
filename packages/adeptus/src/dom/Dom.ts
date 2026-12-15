import { Context, Layer } from "effect"

/**
 * The document a screen is drawn in (a browser's page, a server request's parsed one,
 * a test's), and what its addresses are resolved against: the one
 * thing of the outlet and the transitions that differs between a browser, a server's
 * request and a test. They ask for it as a service, so none of them reads the global
 * scope, and which document it is gets decided once, where the app is put together.
 *
 * ```ts
 * Outlet.mount(router, root, views, options).pipe(Effect.provide(Dom.layer({ document, base: () => url })))
 * ```
 *
 * @since 0.1.0
 * @category Ports
 */
export class Dom
  extends /*#__PURE__*/ Context.Service<
    Dom,
    {
      /** The document every view is handed (`ViewTools.document`), and the one the
       * transitions run in. */
      readonly document: Document
      /** What a view's addresses are resolved against, read each time it is used: a
       * browser's changes as it navigates. */
      readonly base: () => URL
    }
  >()("adeptus/dom/Dom")
{
  /** A document given: a server's own for a request, a test's. */
  static readonly layer = (dom: Dom["Service"]): Layer.Layer<Dom> => Layer.succeed(Dom, dom)
}

/** What the service holds: its own shape, derived from its tag.
 *
 * @since 0.1.0
 * @category Ports
 */
export type DomShape = Dom["Service"]
