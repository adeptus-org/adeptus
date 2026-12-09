/**
 * The layers under the router, for whoever builds one by hand (a test in memory, a
 * renderer of its own): the history, the data store (a `Cache` port read through the
 * `Loads` in flight), HTTP freshness and the Renderer port. An app on the web needs none of them: `WebRouter.layer` or `start` sews them.
 */
export * as Navigation from "./navigation"
export * as Store from "./core/store/Store"
export * as Cache from "./core/cache/Cache"
export * as Loads from "./core/loads/Loads"
export * as Freshness from "./core/cache/Freshness"
export * as Renderer from "./core/Renderer"
