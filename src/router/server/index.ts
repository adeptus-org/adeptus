/**
 * The router on a server: renders a route's first screen, with the same routes and
 * pages as the client, into the page's HTML, and ships the entries of the queries it read for
 * the client to hydrate (`WebRouter.layer({ hydrate: true })`). Over the standard
 * `Request` and `Response` alone: no code of any one runtime.
 */
export { CurrentRequest, handler, LateEntry, PAYLOAD_ID, serializeLate, serializePayload, ServerPayload, ServerRouter, ShippedEntry } from "./ServerRouter"
export type { HandlerOptions, ServerDom } from "./ServerRouter"
