import { Clock, Context, Duration, Effect, Layer, Option, Redacted, Result, Schema, Stream } from "effect"
import { Base64Url } from "effect/encoding"
import * as Cookies from "effect/http/Cookies"
import { type Identity, SessionIdentity } from "../core/Session"
import { CurrentRequest } from "./Request"
import { type CookieOptions, type InvalidCookie, ResponseHeaders } from "./ResponseHeaders"

/** How a signed session cookie is kept.
 *
 * @since 0.2.0
 * @category Session
 */
export interface SignedSessionOptions {
  /** The cookie's name. */
  readonly name: string
  /** At least 32 characters, from the server's configuration, never the client's. */
  readonly secret: Redacted.Redacted<string>
  /** How long a sign-in lasts. The expiry is signed with the identity, so an old
   * cookie is refused even if a browser keeps it. */
  readonly maxAge: Duration.Input
  /** `Secure` on the cookie. Defaults to whether the request was made over HTTPS. */
  readonly secure?: boolean
}

/** A secret too short to sign a session with.
 *
 * @since 0.2.0
 * @category Session
 */
export class WeakSessionSecret
  extends /*#__PURE__*/ Schema.TaggedError<WeakSessionSecret>()("WeakSessionSecret", {
    name: Schema.String,
  })
{
  override get message() {
    return `The secret of the ${this.name} session cookie must have at least 32 characters.`
  }
}

/**
 * The current request's signed session: who it is, and how a form action changes
 * that. `signIn` and `signOut` set the cookie on the action's response through
 * `ResponseHeaders`. The identity the request arrived with is its `SessionIdentity`.
 *
 * @since 0.2.0
 * @category Session
 */
export class SignedSession
  extends /*#__PURE__*/ Context.Service<
    SignedSession,
    {
      /** Whom a valid, unexpired cookie names. None without one. */
      readonly identity: Option.Option<Identity>
      readonly signIn: (identity: Identity) => Effect.Effect<void, InvalidCookie>
      readonly signOut: Effect.Effect<void, InvalidCookie>
    }
  >()("adeptus/server/SignedSession") {}

const text = new TextEncoder()
// The cookie's value: its expiry and the identity, then their signature.
const Payload = /*#__PURE__*/ Schema.Struct({ expires: Schema.Finite, identity: Schema.String })
const decodePayload = /*#__PURE__*/ Schema.decodeUnknownOption(/*#__PURE__*/ Schema.fromJsonString(Payload))
const encodePayload = /*#__PURE__*/ Schema.encodeSync(/*#__PURE__*/ Schema.fromJsonString(Payload))

const bytesOf = (value: string) => Result.getOrUndefined(Base64Url.decode(value))

/**
 * A session kept in an HMAC-signed, `HttpOnly`, `SameSite=Lax` cookie: the identity
 * and its expiry, signed with `secret`. Provides `SessionIdentity` for the router and
 * `SignedSession` for actions. Build it per request (`services` or `requestLayer`).
 * The form actions' same-origin check still applies to every submission. Fails with
 * `WeakSessionSecret` when `secret` is shorter than 32 characters.
 *
 * @example
 * ```ts
 * import { signedCookieSession } from "@adeptus/core/server"
 * import { Redacted } from "effect"
 *
 * // Built for each request (`services` in src/app.server.ts).
 * export const session = signedCookieSession({
 *   name: "app_session",
 *   secret: Redacted.make(process.env.SESSION_SECRET ?? ""),
 *   maxAge: "7 days",
 * })
 * ```
 *
 * @since 0.2.0
 * @category Session
 */
export const signedCookieSession = (
  options: SignedSessionOptions,
): Layer.Layer<SignedSession | SessionIdentity, WeakSessionSecret, ResponseHeaders> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const secret = Redacted.value(options.secret)
      if (secret.length < 32) return yield* new WeakSessionSecret({ name: options.name })
      const key = yield* Effect.promise(() =>
        crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
          "sign",
          "verify",
        ]),
      )
      const headers = yield* ResponseHeaders
      const request = yield* CurrentRequest
      const now = yield* Clock.currentTimeMillis
      const secure = options.secure ?? Option.exists(request, ({ url }) => new URL(url).protocol === "https:")
      const cookie: CookieOptions = { httpOnly: true, sameSite: "lax", path: "/", secure }

      const verified = Effect.fnUntraced(function* (value: string) {
        const [body, signature] = value.split(".")
        const data = body === undefined ? undefined : bytesOf(body)
        const mac = signature === undefined ? undefined : bytesOf(signature)
        if (body === undefined || data === undefined || mac === undefined) return Option.none<Identity>()
        const valid = yield* Effect.promise(() =>
          crypto.subtle.verify("HMAC", key, new Uint8Array(mac), text.encode(body)),
        )
        return Option.filter(
          Option.filter(decodePayload(new TextDecoder().decode(data)), () => valid),
          ({ expires }) => expires > now,
        ).pipe(Option.map(({ identity }) => identity))
      })
      const sent = Option.flatMap(
        Option.flatMap(request, (one) => Option.fromNullOr(one.headers.get("cookie"))),
        (header) => Option.fromUndefinedOr(Cookies.parseHeader(header)[options.name]),
      )
      const identity = yield* Option.match(sent, { onNone: () => Effect.succeedNone, onSome: verified })

      const signIn = Effect.fnUntraced(function* (who: Identity) {
        const maxAge = Duration.fromInputUnsafe(options.maxAge)
        const expires = (yield* Clock.currentTimeMillis) + Duration.toMillis(maxAge)
        const body = Base64Url.encode(encodePayload({ expires, identity: who }))
        const mac = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, text.encode(body)))
        yield* headers.setCookie(options.name, body + "." + Base64Url.encode(new Uint8Array(mac)), {
          ...cookie,
          maxAge,
        })
      })
      return Context.make(
        SignedSession,
        SignedSession.of({
          identity,
          signIn,
          signOut: headers.expireCookie(options.name, { path: cookie.path }),
        }),
      ).pipe(
        Context.add(SessionIdentity, {
          current: Effect.succeed(Option.getOrElse(identity, () => "")),
          changes: Stream.empty,
        }),
      )
    }),
  )
