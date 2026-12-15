import { checkPages, type DispatchOptions, type ServerEntry } from "../host/Dispatch"
import { serveRequest } from "../host/Production"

/** What `createFetchHandler` serves besides the entry: the built client index the
 * documents are drawn in, the client's assets, and the endpoint prefixes.
 *
 * @since 0.1.0
 * @category Server
 */
export interface FetchOptions extends DispatchOptions {
  /** The built client index. A lazy loader runs only on a document request. */
  readonly template: string | (() => Promise<string>)
  /** Omit when the hosting platform serves client assets before this handler. */
  readonly asset?: (request: Request) => Promise<Response | undefined>
}

/** Expose the same document, query and form routes on a Web Fetch host.
 * The host owns the shared entry and may dispose it after requests drain.
 *
 * @since 0.1.0
 * @category Server
 */
export function createFetchHandler(entry: ServerEntry, options: FetchOptions) {
  checkPages(entry, options)
  const { template, asset } = options
  const load = typeof template === "string" ? async () => template : template
  return async (request: Request): Promise<Response> => {
    const response = await serveRequest(request, entry, options, load, async () => asset?.(request))
    if (request.method !== "HEAD") return response
    await response.body?.cancel()
    return new Response(null, response)
  }
}
