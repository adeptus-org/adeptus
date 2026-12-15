import { openAsBlob } from "node:fs"
import { readFile, readdir, stat } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import * as Option from "effect/Option"
import * as Mime from "effect/http/Mime"
import { checkPages, type DispatchOptions, type ServerEntry } from "../host/Dispatch"
import { IfNoneMatch, listed } from "../server/HeaderLists"
import { requestOf, send } from "../host/Node"
import { serveRequest } from "../host/Production"

export { dispatch, type DispatchOptions, type ServerEntry } from "../host/Dispatch"
/** Node's request and response, as the standard ones a server entry takes and gives. */
export { requestOf, send } from "../host/Node"

/** Where and how `serve` listens: the built client's directory, the port and host,
 * the public origin, and how long `close` waits for open responses.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface ServeOptions extends DispatchOptions {
  /** Directory containing the built index.html and public assets. */
  readonly clientDir: string | URL
  /** Defaults to PORT or 3000. Use zero for an available port. */
  readonly port?: number
  /** Defaults to HOST or 127.0.0.1. */
  readonly host?: string
  /** Public origin used by redirects and the same-origin check of form actions.
   * Defaults to ORIGIN, or the listener's own address. On a loopback listener
   * `localhost`, `127.0.0.1` and `[::1]` are the same origin. Set ORIGIN behind a
   * proxy, or forms submitted from the public address are refused with a 403. */
  readonly origin?: string
  /** Milliseconds `close` waits for open responses before it cuts them (10 seconds by
   * default). Their requests are aborted, so their scopes close before `dispose`. */
  readonly shutdownTimeout?: number
}

/** A server `serve` started: its port and URL, `close`, which drains it and disposes
 * the entry, and `revalidate`, which forgets kept documents.
 *
 * @since 0.2.0
 * @category Hosting
 */
export interface Served {
  readonly port: number
  /** The origin requests are answered for: what to open in a browser. */
  readonly url: string
  readonly close: () => Promise<void>
  /** Forgets the documents the entry keeps of these paths (`keepDocuments`): the next
   * request for one draws it anew. For a deploy or a CMS hook to call. */
  readonly revalidate: (paths: ReadonlyArray<string>) => Promise<void>
}

interface Asset {
  readonly path: string
  readonly etag: string
  readonly cacheControl: string
}

/** Vite names the files of `assets/` by their content: they never change under a name. */
const IMMUTABLE = "public, max-age=31536000, immutable"
/** Any other public file may change between deploys: reuse it only after asking. */
const REVALIDATE = "public, no-cache"

/** Only serve regular files found at startup. The URL never becomes a disk path.
 * Each answers to its validator with 304. Compression is left to the proxy or CDN. */
async function clientAssets(directory: string) {
  const files = new Map<string, Asset>()
  for (const file of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const path = join(file.parentPath, file.name)
    const name = relative(directory, path).split(sep).join("/")
    if (name === "index.html" || /(?:^|\/)\.(?!well-known\/)/.test(name)) continue
    const { size, mtimeMs } = await stat(path)
    files.set("/" + name, {
      path,
      etag: `W/"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}"`,
      cacheControl: name.startsWith("assets/") ? IMMUTABLE : REVALIDATE,
    })
  }
  return async (name: string, request: Request) => {
    const file = files.get(name)
    if (!file) return undefined
    const headers = { etag: file.etag, "cache-control": file.cacheControl, "x-content-type-options": "nosniff" }
    // Weak comparison: the listed tags come without their W/ prefix.
    if (
      listed(IfNoneMatch, request.headers.get("if-none-match")).some((tag) => "W/" + tag === file.etag || tag === "*")
    ) {
      return new Response(null, { status: 304, headers })
    }
    const type = Option.getOrElse(Mime.getType(file.path), () => "application/octet-stream")
    const blob = await openAsBlob(file.path, { type })
    return new Response(blob, { headers: { ...headers, "content-length": String(blob.size) } })
  }
}

/** Serve a built Adeptus app without starting Vite. Closing the listener drains
 * active responses before disposing the server entry's services.
 *
 * @example
 * ```ts
 * import { serve } from "@adeptus/core/node"
 *
 * const entry = {
 *   render: () => new Response("<!doctype html><h1>Hello</h1>", { headers: { "content-type": "text/html" } }),
 * }
 *
 * const served = await serve(entry, { clientDir: new URL("../client/", import.meta.url), port: 0 })
 * console.log(`Listening at ${served.url}`)
 * ```
 *
 * @since 0.1.0
 * @category Hosting
 */
export async function serve(entry: ServerEntry, options: ServeOptions): Promise<Served> {
  const host = options.host ?? process.env.HOST ?? "127.0.0.1"
  const port = options.port ?? Number(process.env.PORT ?? 3000)
  const origin = options.origin ?? process.env.ORIGIN
  const shutdownTimeout = options.shutdownTimeout ?? 10_000
  const directory =
    typeof options.clientDir === "string" ? resolve(options.clientDir) : fileURLToPath(options.clientDir)
  const pending = new Set<Promise<void>>()
  const server = createServer()

  async function shutdown() {
    try {
      if (server.listening) {
        const closed = new Promise<void>((done, reject) => server.close((error) => (error ? reject(error) : done())))
        server.closeIdleConnections()
        // Past the deadline, every response still open is cut: its request is aborted,
        // and its loads and request services are interrupted and released.
        const deadline = setTimeout(() => server.closeAllConnections(), shutdownTimeout)
        try {
          await closed
        } finally {
          clearTimeout(deadline)
        }
      }
      // A disconnected client may still have an interrupted read unwinding.
      await Promise.allSettled(pending)
    } finally {
      await entry.dispose?.()
    }
  }

  try {
    checkPages(entry, options)
    const [shell, asset] = await Promise.all([readFile(join(directory, "index.html"), "utf8"), clientAssets(directory)])
    const template = async () => shell
    const hostname = host.includes(":") ? "[" + host + "]" : host
    const base = new URL(origin ?? "http://" + hostname)
    if (base.protocol !== "http:" && base.protocol !== "https:") throw new TypeError("ORIGIN must use HTTP or HTTPS")
    async function handle(incoming: IncomingMessage, outgoing: ServerResponse) {
      try {
        // Neither Host nor an absolute request target can change the configured origin.
        const url = URL.parse(incoming.url ?? "/", base.origin)
        if (!url || url.origin !== base.origin || url.username || url.password) {
          outgoing.writeHead(400).end()
          return
        }
        const request = requestOf(incoming, outgoing, url)
        const response = await serveRequest(request, entry, options, template, (path) => asset(path, request))
        await send(response, outgoing, request.signal)
      } catch (error) {
        if (outgoing.destroyed) return
        console.error(error)
        if (outgoing.headersSent) outgoing.destroy()
        else outgoing.writeHead(500).end("Internal Server Error")
      }
    }
    server.on("request", (incoming, outgoing) => {
      const task = handle(incoming, outgoing)
      pending.add(task)
      void task.finally(() => pending.delete(task))
    })
    await new Promise<void>((done, reject) => {
      server.once("error", reject)
      server.listen(port, host, () => {
        server.off("error", reject)
        done()
      })
    })
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Expected a listening TCP server")
    if (!origin) base.port = String(address.port)
    let closing: Promise<void> | undefined
    return {
      port: address.port,
      url: base.href,
      close: () => (closing ??= shutdown()),
      revalidate: async (paths) => {
        await entry.revalidate?.(paths)
      },
    }
  } catch (error) {
    await shutdown()
    throw error
  }
}
