import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"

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
 * A reader that leaves ends the response: the body is cancelled and the promise
 * settles. It rejects only when the body itself fails.
 *
 * @since 0.1.0
 * @category Hosting
 */
export async function send(response: Response, outgoing: ServerResponse, signal: AbortSignal): Promise<void> {
  // A client can leave while a slow endpoint is still producing its response.
  // Release the body without writing to a closed socket.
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
  await stream(response.body, outgoing, signal)
}

/** Copies a body to the socket, waiting for it to drain. `pipeline` over a Web stream
 * waits for a read the body may never answer once the reader left, so the copy is
 * written out: leaving cancels the reader, which ends the pending read. */
async function stream(body: ReadableStream<Uint8Array>, outgoing: ServerResponse, signal: AbortSignal) {
  const reader = body.getReader()
  const left = new AbortController()
  const leave = () => left.abort()
  const cancel = () => void reader.cancel().catch(() => undefined)
  outgoing.once("close", leave)
  signal.addEventListener("abort", leave, { once: true })
  left.signal.addEventListener("abort", cancel, { once: true })
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done || left.signal.aborted) break
      if (!outgoing.write(chunk.value)) await drained(outgoing, left.signal)
    }
    if (!left.signal.aborted) outgoing.end()
  } catch (error) {
    // The reader left: the response ends with it. Anything else is the body's failure.
    if (left.signal.aborted) return
    outgoing.destroy(error instanceof Error ? error : undefined)
    throw error
  } finally {
    outgoing.off("close", leave)
    signal.removeEventListener("abort", leave)
    left.signal.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
}

/** The socket asks for more, or the reader left. */
const drained = (outgoing: ServerResponse, left: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      outgoing.off("drain", done)
      left.removeEventListener("abort", done)
      resolve()
    }
    outgoing.once("drain", done)
    left.addEventListener("abort", done, { once: true })
  })
