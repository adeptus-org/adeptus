import { checkPages, type DispatchOptions, type ServerEntry } from "../host/Dispatch"
import { serveRequest } from "../host/Production"

export type { ServerEntry } from "../host/Dispatch"

/** The bindings a Worker needs: `ASSETS`, which serves the built client.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface WorkerEnv {
  readonly ASSETS: { fetch(request: Request): Promise<Response> }
}

/** What a Worker's request is handed besides its bindings: `waitUntil`, which keeps it
 * alive until a response body has ended.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void
}

/** How `createWorker` serves: the endpoint prefixes, and where a direct request for
 * the shell is redirected.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface WorkerOptions extends DispatchOptions {
  /** Where to redirect a direct request for the shell. Defaults to "/". */
  readonly indexRedirect?: string
}

/** Fetch the built shell with a fresh GET, even for HEAD or a native form.
 * The browser's cookies, range and conditional headers belong to the page. */
async function readShell(request: Request, env: WorkerEnv): Promise<string> {
  const url = new URL("/index.html", request.url)
  const response = await env.ASSETS.fetch(new Request(url, { signal: request.signal }))
  if (response.status !== 200) {
    await response.body?.cancel()
    throw new Error(`Could not load /index.html from ASSETS (HTTP ${response.status})`)
  }
  return response.text()
}

/** Serve a built app on a Worker with an ASSETS binding. Set HTML and
 * not-found handling to "none" and route /index.html and APIs to the Worker.
 * A factory owns one request's services. A plain entry is shared by the isolate.
 *
 * @example
 * ```ts
 * import { createWorker } from "@adeptus/core/worker"
 *
 * export default createWorker({
 *   render: () => new Response("<!doctype html><h1>Hello</h1>", { headers: { "content-type": "text/html" } }),
 * })
 * ```
 *
 * @since 0.1.0
 * @category Hosting
 */
export function createWorker<Env extends WorkerEnv = WorkerEnv, Context extends WorkerContext = WorkerContext>(
  source: ServerEntry | ((env: Env, ctx: Context) => ServerEntry),
  options: WorkerOptions = {},
) {
  return {
    async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
      const entry = typeof source === "function" ? source(env, ctx) : source
      let dispose = typeof source === "function" ? entry.dispose : undefined
      try {
        checkPages(entry, options)
        const response = await serveRequest(
          request,
          entry,
          options,
          () => readShell(request, env),
          () => env.ASSETS.fetch(request),
          options.indexRedirect,
        )
        if (request.method === "HEAD") {
          await response.body?.cancel()
          return new Response(null, response)
        }
        if (!dispose || !response.body) return response
        // Keep request services alive through the last byte or cancellation.
        const stream = new TransformStream<Uint8Array, Uint8Array>()
        const closed = response.body.pipeTo(stream.writable)
        ctx.waitUntil(closed.then(dispose, dispose))
        dispose = undefined
        return new Response(stream.readable, response)
      } catch (error) {
        console.error(error)
        return new Response("Internal Server Error", { status: 500 })
      } finally {
        await dispose?.()
      }
    },
  }
}
