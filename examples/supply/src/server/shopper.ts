import { createHash } from "node:crypto"
import { Option } from "effect"
import { sessionCookie, supplyCookies } from "./network.ts"

export function addCookie(headers: Headers, value: string, url: URL) {
  const secure = url.protocol === "https:" && !/;\s*Secure\b/i.test(value)
  headers.append("Set-Cookie", secure ? value + "; Secure" : value)
}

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
export const identityOf = (cookie: string) => createHash("sha256").update(cookie).digest("hex")
