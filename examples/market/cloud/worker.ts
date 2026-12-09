import template from "../dist/client/index.html?raw"
import { handleRequest, render } from "../src/entry.server"

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === "/index.html") return Response.redirect(new URL("/public-demo/" + url.search, url), 302)
    const endpoint = handleRequest(request)
    if (endpoint) return endpoint
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } })
    }
    const response = await render(request, template)
    if (request.method !== "HEAD") return response
    await response.body?.cancel()
    return new Response(null, response)
  },
}
