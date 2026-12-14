/**
 * The router on a server: renders a route's first screen, with the same routes and
 * pages as the client, into the page's HTML, and ships the entries of the queries it read for
 * the client to hydrate (`WebRouter.layer({ hydrate: true })`). Over the standard
 * `Request` and `Response` alone: no code of any one runtime.
 */
export { addressRenderIds, CurrentRequest, handler, InitialDatum, LateEntry, PAYLOAD_ID, RenderIds, serializeLate, serializePayload, ServerPayload, ServerRouter, ShippedEntry } from "./ServerRouter"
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
