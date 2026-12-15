import { Context, Effect, Ref, Result, Schema } from "effect"
import * as Cookies from "effect/http/Cookies"

/** What a cookie is set with: its path, lifetime, and who may read it.
 *
 * @since 0.2.0
 * @category Server
 */
export type CookieOptions = NonNullable<Cookies.Cookie["options"]>

/** Headers the framework owns for every response it writes. */
const reserved = new Set(["cache-control", "content-length", "content-type", "location", "set-cookie"])

/** A header the app may not set: the framework writes it, or `setCookie` does.
 *
 * @since 0.2.0
 * @category Server
 */
export class ReservedHeader
  extends /*#__PURE__*/ Schema.TaggedError<ReservedHeader>()("ReservedHeader", {
    name: Schema.String,
  })
{
  override get message() {
    return `The ${this.name} header is written by Adeptus. Use setCookie for cookies, and the action's redirect for its destination.`
  }
}

/** A cookie whose name, value, path or domain cannot be sent.
 *
 * @since 0.2.0
 * @category Server
 */
export class InvalidCookie
  extends /*#__PURE__*/ Schema.TaggedError<InvalidCookie>()("InvalidCookie", {
    name: Schema.String,
    reason: Schema.String,
  })
{
  override get message() {
    return `The cookie ${this.name} cannot be set: ${this.reason}.`
  }
}

/**
 * The headers and cookies the app adds to the response of the current request: a
 * session's cookie after a sign-in, say. A form action, a query endpoint, a guard or
 * the request's Layer can use it. They go out with the action's 303, its JSON reply or
 * its 422, and with a document sent once its first screen is drawn. A document that
 * sets a cookie is private and never stored by a shared cache.
 *
 * @example
 * ```ts
 * import { ResponseHeaders } from "@adeptus/core/server"
 * import { Effect } from "effect"
 *
 * export const remember = Effect.gen(function*() {
 *   const headers = yield* ResponseHeaders
 *   yield* headers.setCookie("theme", "dark", { path: "/", maxAge: "30 days" })
 *   yield* headers.append("x-robots-tag", "noindex")
 * })
 * ```
 *
 * @since 0.2.0
 * @category Server
 */
export class ResponseHeaders
  extends /*#__PURE__*/ Context.Service<
    ResponseHeaders,
    {
      /** Add a header. The framework's own (content type, caching, location, cookies) are refused. */
      readonly append: (name: string, value: string) => Effect.Effect<void, ReservedHeader>
      /** Set a cookie, replacing one of the same name, domain and path set earlier in this request. */
      readonly setCookie: (name: string, value: string, options?: CookieOptions) => Effect.Effect<void, InvalidCookie>
      /** Tell the browser to forget a cookie. Give the path and domain it was set with. */
      readonly expireCookie: (
        name: string,
        options?: Pick<CookieOptions, "domain" | "path">,
      ) => Effect.Effect<void, InvalidCookie>
    }
  >()("adeptus/server/ResponseHeaders") {}

interface Said {
  readonly headers: ReadonlyArray<readonly [string, string]>
  readonly cookies: Cookies.Cookies
}

/** One request's headers: the service, and what it said so far, to write on its response. */
export interface Collected {
  readonly service: ResponseHeaders["Service"]
  /** Whether any cookie was set or expired: a response that carries one is private. */
  readonly setsCookies: Effect.Effect<boolean>
  /** Writes what was said onto a response the framework built. */
  readonly writeTo: (headers: Headers) => Effect.Effect<void>
}

const cookie = (name: string, made: Result.Result<Cookies.Cookie, Cookies.CookiesError>) =>
  Result.match(made, {
    onSuccess: Effect.succeed,
    onFailure: (error) => Effect.fail(new InvalidCookie({ name, reason: error.reason._tag })),
  })

export const make: Effect.Effect<Collected> = /*#__PURE__*/ Effect.map(
  /*#__PURE__*/ Ref.make<Said>({ headers: [], cookies: Cookies.empty }),
  (said): Collected => ({
    service: ResponseHeaders.of({
      append: (name, value) =>
        reserved.has(name.toLowerCase())
          ? Effect.fail(new ReservedHeader({ name }))
          : Ref.update(said, ({ headers, cookies }) => ({ headers: [...headers, [name, value] as const], cookies })),
      setCookie: (name, value, options) =>
        Effect.flatMap(cookie(name, Cookies.makeCookie(name, value, options)), (made) =>
          Ref.update(said, ({ headers, cookies }) => ({ headers, cookies: Cookies.setCookie(cookies, made) })),
        ),
      expireCookie: (name, options) =>
        Effect.flatMap(
          cookie(name, Cookies.makeCookie(name, "", { ...options, maxAge: 0, expires: new Date(0) })),
          (made) =>
            Ref.update(said, ({ headers, cookies }) => ({ headers, cookies: Cookies.setCookie(cookies, made) })),
        ),
    }),
    setsCookies: Effect.map(Ref.get(said), ({ cookies }) => !Cookies.isEmpty(cookies)),
    writeTo: (target) =>
      Effect.map(Ref.get(said), ({ headers, cookies }) => {
        for (const [name, value] of headers) target.append(name, value)
        for (const line of Cookies.toSetCookieHeaders(cookies)) target.append("set-cookie", line)
      }),
  }),
)
