import { Boolean as Bool, Clock, Effect, Option, Schema } from "effect"
import { Hex } from "effect/encoding"
import { HttpServerResponse } from "effect/http"
import { remainingAt, type CacheRead } from "../../core/cache/CacheContract"
import { lifetimeHeader, lifetimeJson } from "../../core/query/RemoteLifetime"
import { IfNoneMatch, listed } from "../HeaderLists"
import { errorStatus } from "./ErrorStatus"

const json = { "content-type": "application/json; charset=utf-8", vary: "Cookie, Authorization" }
const noStore = { ...json, "cache-control": "private, no-store" }
const encodeLifetime = /*#__PURE__*/ Schema.encodeEffect(lifetimeJson)

export const queryFailure = (body: string, status: number | undefined) =>
  HttpServerResponse.text(body, { headers: noStore, status: Option.getOrElse(errorStatus(status), () => 422) })

// A validator describes this JSON representation, independently of upstream validators.
const validator = (body: string) =>
  Effect.promise(async () => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))
    return '"' + Hex.encode(new Uint8Array(hash)) + '"'
  })

/** HTTP caches must revalidate even while the client's session-aware Store may
 * reuse the answer. Charge serialization and hashing to the lifetime of the read. */
export const querySuccess = (body: string, read: CacheRead, condition: string | null) =>
  Bool.match(read.storable, {
    onFalse: () =>
      Effect.map(encodeLifetime(null), (lifetime) =>
        HttpServerResponse.text(body, { headers: { ...noStore, [lifetimeHeader]: lifetime } }),
      ),
    onTrue: () =>
      Effect.gen(function* () {
        const etag = yield* validator(body)
        const timing = remainingAt(read.lifetime, read.at, yield* Clock.currentTimeMillis)
        const headers = {
          ...json,
          "cache-control": "private, no-cache",
          etag,
          [lifetimeHeader]: yield* encodeLifetime(timing),
        }
        return Bool.match(
          listed(IfNoneMatch, condition).some((tag) => tag === etag || tag === "*"),
          {
            onTrue: () => HttpServerResponse.empty({ status: 304, headers }),
            onFalse: () => HttpServerResponse.text(body, { headers }),
          },
        )
      }),
  })
