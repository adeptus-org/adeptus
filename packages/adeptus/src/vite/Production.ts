import { respond, targetFor, type DispatchOptions, type ServerEntry } from "./Dispatch"

/** Only a file from the client build may preempt a document. Keep endpoint
 * mounts, writes and the private document shell out of static routing. */
export async function serveRequest(
  request: Request,
  entry: ServerEntry,
  options: DispatchOptions,
  template: () => Promise<string>,
  asset: (path: string) => Promise<Response | undefined>,
  indexRedirect = "/",
): Promise<Response> {
  const url = new URL(request.url)
  const target = targetFor(url, request.method, request.headers.get("accept"), options, entry)
  if (target !== "endpoint" && (request.method === "GET" || request.method === "HEAD")) {
    let path: string
    try {
      path = decodeURIComponent(url.pathname)
    } catch {
      return new Response(null, { status: 400 })
    }
    if (path === "/index.html") {
      url.pathname = indexRedirect
      return Response.redirect(url.href, 308)
    }
    // A separator inside a URL parameter belongs to the router. Letting an
    // asset binding normalize it could turn a different URL into /index.html.
    if (path !== "/" && !/%2f|%5c|\/\//i.test(url.pathname)) {
      const file = await asset(path)
      if (file) {
        if (file.status !== 404 || target === "pass") return file
        await file.body?.cancel()
      }
    }
  }
  return respond(request, entry, template, target)
}
