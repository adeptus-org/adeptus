import { Boolean as Bool, Option } from "effect"
import { sessionCookie, supplyCookies } from "./network.ts"

export function addCookie(headers: Headers, value: string, url: URL) {
  const secure = url.protocol === "https:" && !/;\s*Secure\b/i.test(value)
  headers.append("Set-Cookie", Bool.match(secure, { onTrue: () => value + "; Secure", onFalse: () => value }))
}

export const withSessionCookie = (response: Response, fresh: Option.Option<string>, url: URL) =>
  Option.match(fresh, {
    onNone: () => response,
    onSome: (value) => {
      addCookie(response.headers, value, url)
      return response
    },
  })

/** Resolve one credential before any parallel reads or the first cart write.
 * Only the shop's cookies, in canonical order, contribute to hydration. */
export function shopperSession(request: Request) {
  const incoming = request.headers.get("cookie") ?? ""
  const fresh = Option.fromUndefinedOr(sessionCookie(incoming))
  const cookie = supplyCookies(
    Option.match(fresh, {
      onNone: () => incoming,
      onSome: (issued) => issued.split(";", 1)[0] + "; " + incoming,
    }),
  )
  return { cookie, fresh }
}

/** A public cache namespace, distinct from the credential accepted by the API. */
export async function identityOf(cookie: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cookie))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}
