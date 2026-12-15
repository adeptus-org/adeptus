import { Boolean as Bool } from "effect"
import { matchesPrefix } from "../../host/Prefix"

export { queryRoute, type Authorize } from "./QueryRoute"
export { eventRoute, type EventRequest, type EventRouteOptions, type ServerEvent } from "./EventRoute"

/** A Web handler with its part of the URL space: what a server entry exports beside
 * `render`. Its `apiPrefixes` tell the host which paths are never documents.
 *
 * @since 0.2.0
 * @category HTTP
 */
export interface Mounted {
  readonly apiPrefixes: ReadonlyArray<`/${string}`>
  readonly handleRequest: (request: Request) => Promise<Response> | undefined
  readonly dispose: () => Promise<void>
}

/** Give a fully provided HttpRouter.toWebHandler its own part of the URL space.
 * The prefix stays on the request. Outside it the document host can continue
 * synchronously. Within it, even a 404 belongs to the API. Export what it returns
 * from the server entry: its `apiPrefixes` keep the host from rendering a document
 * there, without repeating the prefix in the Vite config.
 *
 * @since 0.1.0
 * @category HTTP
 */
export const mount = (
  prefix: `/${string}`,
  api: {
    readonly handler: (request: Request) => Promise<Response>
    readonly dispose: () => Promise<void>
  },
): Mounted => ({
  apiPrefixes: [prefix],
  handleRequest: (request: Request) =>
    Bool.match(matchesPrefix(new URL(request.url).pathname, prefix), {
      onTrue: () => api.handler(request),
      onFalse: () => undefined,
    }),
  dispose: api.dispose,
})

/** Several mounts as one: each request goes to the first whose prefix it is under, and
 * `dispose` releases them all. `export const { handleRequest, dispose, apiPrefixes } =
 * mounts(mount("/api", api), mount("/_data", data))`.
 *
 * @since 0.2.0
 * @category HTTP
 */
export const mounts = (...all: ReadonlyArray<Mounted>): Mounted => ({
  apiPrefixes: all.flatMap((one) => one.apiPrefixes),
  handleRequest: (request: Request) => {
    for (const one of all) {
      const response = one.handleRequest(request)
      if (response !== undefined) return response
    }
    return undefined
  },
  dispose: () => Promise.all(all.map((one) => one.dispose())).then(() => undefined),
})
