/**
 * The router on a server: renders a route's first screen, with the same routes and
 * pages as the client, into the page's HTML, and ships the entries of the queries it read for
 * the client to hydrate (`WebRouter.layer({ hydrate: true })`). Over the standard
 * `Request` and `Response` alone: no code of any one runtime.
 */
import { CurrentRequest, handler, RenderIds } from "./ServerRouter"
import { DocumentShell } from "./document/Shell"
import { routes } from "./ServerRoutes"

export { addressRenderIds, CurrentRequest, handler, InitialDatum, LateEntry, PAYLOAD_ID, RenderIds, serializeLate, serializePayload, ServerPayload, ShippedEntry } from "./ServerRouter"
export { RefusedFormShell, routes, type RoutesOptions } from "./ServerRoutes"

/** The router on a server: `handler` for one request handler, `routes` for the routes of
 * Effect's HttpRouter. */
export const ServerRouter = { handler, routes, CurrentRequest, DocumentShell, RenderIds }
export type { HandlerOptions } from "./ServerRouter"
export { createServerEntry, type ServerCheck, type ServerEntry, type ServerEntryOptions } from "./ServerEntry"
export { createFetchHandler, type FetchOptions } from "./Fetch"
export { DocumentParts, DocumentShell, InvalidShell } from "./document/Shell"
export { KeptDocuments } from "./document/KeptDocuments"
export type { KeptDocumentsShape, MemoryOptions as KeepDocuments } from "./document/KeptDocuments"
export type { ServerDom, Shell } from "./document/Shell"

export { ServerActions } from "./Actions"
export { InvalidCookie, ReservedHeader, ResponseHeaders, type CookieOptions } from "./ResponseHeaders"
export { signedCookieSession, SignedSession, WeakSessionSecret, type SignedSessionOptions } from "./SignedSession"
export { InvalidPublicConfig, Service as publicConfigService } from "../screen/PublicConfig"
export type { ConfigInput, ConfigSchema, ConfigServiceClass, EncodedPublicConfig } from "../screen/PublicConfig"
