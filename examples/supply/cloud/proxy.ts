import { supplyCookies } from "../src/server/network.ts"

export function responseCookies(headers: Headers): string[] {
  // workerd also supports the older getAll API for Set-Cookie.
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie()
  return (headers as Headers & { getAll(key: string): string[] }).getAll("Set-Cookie")
}

export function addCookie(headers: Headers, value: string, url: URL) {
  headers.append("Set-Cookie", url.protocol === "https:" && !/;\s*Secure\b/i.test(value) ? value + "; Secure" : value)
}

export async function proxyApi(request: Request, apiOrigin: string) {
  const url = new URL(request.url)
  const destination = new URL(apiOrigin)
  destination.pathname = url.pathname
  destination.search = url.search
  const headers = new Headers()
  const cookies = supplyCookies(request.headers.get("cookie") ?? "")
  if (cookies) headers.set("cookie", cookies)
  const contentType = request.headers.get("content-type")
  if (contentType) headers.set("content-type", contentType)
  const result = await fetch(destination, {
    method: request.method === "HEAD" ? "GET" : request.method,
    headers,
    signal: request.signal,
    redirect: "manual",
    ...(request.body && { body: request.body, duplex: "half" }),
  })
  const reply = new Headers()
  for (const name of ["content-type", "cache-control", "vary", "server-timing", "allow", "retry-after"]) {
    const value = result.headers.get(name)
    if (value) reply.set(name, value)
  }
  for (const value of responseCookies(result.headers)) {
    if (supplyCookies(value.split(";", 1)[0])) addCookie(reply, value, url)
  }
  if (request.method === "HEAD") await result.body?.cancel()
  return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, headers: reply })
}
