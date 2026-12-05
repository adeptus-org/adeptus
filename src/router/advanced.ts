/**
 * The layers under the router, for whoever builds one by hand (a test in memory, a
 * renderer of its own): the history, the data store, HTTP freshness and the Renderer
 * port. An app on the web needs none of them: `WebRouter.layer` or `start` sews them.
 */
export * as Navigation from "./navigation/Navigation"
export * as Store from "./core/Store"
export * as Freshness from "./core/Freshness"
export * as Renderer from "./core/Renderer"
