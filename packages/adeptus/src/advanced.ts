/**
 * The layers under the router, for whoever builds one by hand (a test in memory, a
 * renderer of its own): the data store (a `Cache` port read through the `Loads` in
 * flight), HTTP freshness and the Renderer port. The history is
 * `@adeptus/core/navigation` and the cache port and its layers `@adeptus/core/cache`.
 * An app on the web needs none of them: `WebRouter.layer` or `start` sews them.
 */
export * as Store from "./core/store/Store"
export * as Loads from "./core/loads/Loads"
export * as Freshness from "./core/cache/Freshness"
export * as Renderer from "./core/Renderer"
