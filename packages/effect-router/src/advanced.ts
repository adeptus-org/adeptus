/**
 * The layers under the router, for whoever builds one by hand (a test in memory, a
 * renderer of its own): the history, the data store (a `Cache` port read through the
 * `Loads` in flight), HTTP freshness and the Renderer port. An app on the web needs none of them: `WebRouter.layer` or `start` sews them.
 */
export * as Navigation from "./navigation"
export * as Store from "./core/Store"
export * as Cache from "./core/Cache"
export * as Loads from "./core/Loads"
export * as Freshness from "./core/Freshness"
export * as Renderer from "./core/Renderer"
