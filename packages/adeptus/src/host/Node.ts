import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"

/** A document request with a signal scoped to the client's connection.
 *
 * @since 0.1.0
 * @category Hosting
 */
export const requestOf = (incoming: IncomingMessage, outgoing: ServerResponse, url: URL): Request => {
  const headers = new Headers()
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  const controller = new AbortController()
  if (outgoing.destroyed) controller.abort()
  else
    outgoing.once("close", () => {
      if (!outgoing.writableFinished) controller.abort()
    })
  const method = incoming.method ?? "GET"
  const body = method === "GET" || method === "HEAD" ? undefined : Readable.toWeb(incoming)
  if (body && !(body instanceof ReadableStream)) throw new TypeError("Expected a Web request stream")
  const init = {
    method,
    headers,
    signal: controller.signal,
    ...(body ? { body, duplex: "half" } : {}),
  }
  return new Request(url, init)
}

/** Send the renderer's response with backpressure and abort its stream on disconnect.
 *
 * @since 0.1.0
 * @category Hosting
 */
export async function send(response: Response, outgoing: ServerResponse, signal: AbortSignal): Promise<void> {
  // A client can leave while a slow endpoint is still producing its response.
  // Release the body without starting a pipeline on a closed socket.
  if (signal.aborted || outgoing.destroyed) {
    await response.body?.cancel()
    return
  }
  outgoing.statusCode = response.status
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") outgoing.setHeader(name, value)
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length) outgoing.setHeader("set-cookie", cookies)
  if (outgoing.req.method === "HEAD" || !response.body) {
    await response.body?.cancel()
    outgoing.end()
    return
  }
  await pipeline(response.body, outgoing, { signal })
}
