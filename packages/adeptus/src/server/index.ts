/**
 * The router on a server: renders a route's first screen, with the same routes and
 * pages as the client, into the page's HTML, and ships the entries of the queries it read for
 * the client to hydrate (`WebRouter.layer({ hydrate: true })`). Over the standard
 * `Request` and `Response` alone: no code of any one runtime.
 */
import { CurrentRequest, handler } from "./ServerRouter"
import { RenderIds } from "./document/RenderPayload"
import { DocumentShell } from "./document/Shell"
import { routes } from "./ServerRoutes"

export { CurrentRequest } from "./ServerRouter"
export { RefusedFormShell, type RoutesOptions } from "./ServerRoutes"

/** The router on a server: `handler` for one request handler, `routes` for the routes of
 * Effect's HttpRouter.
 *
 * @since 0.1.0
 * @category Server
 */
export const ServerRouter = {
  handler,
  routes,
  /**
   * The request being served, to guards and loaders during a server operation: none
   * outside one.
   *
   * @since 0.1.0
   * @category Server
   */
  CurrentRequest,
  DocumentShell,
  /**
   * Where each render's id comes from: a random UUID unless a Layer says otherwise (a
   * test's, or a prerendered site's, whose ids come from the address drawn).
   *
   * @since 0.1.0
   * @category Server
   */
  RenderIds,
}
export type { HandlerOptions } from "./ServerRouter"
export { createServerEntry, type ServerCheck, type ServerEntry, type ServerEntryOptions } from "./ServerEntry"
export { createFetchHandler, type FetchOptions } from "./Fetch"
export { DocumentShell, InvalidShell } from "./document/Shell"
export { KeptDocuments } from "./document/KeptDocuments"
export type { KeptDocumentsShape, MemoryOptions as KeepDocuments } from "./document/KeptDocuments"
export type { ServerDom, Shell } from "./document/Shell"

export { ServerActions } from "./Actions"
export { InvalidCookie, ReservedHeader, ResponseHeaders, type CookieOptions } from "./ResponseHeaders"
export { signedCookieSession, SignedSession, WeakSessionSecret, type SignedSessionOptions } from "./SignedSession"
export { InvalidPublicConfig } from "../screen/PublicConfig"
export type { ConfigInput, ConfigSchema, ConfigServiceClass, EncodedPublicConfig } from "../screen/PublicConfig"
