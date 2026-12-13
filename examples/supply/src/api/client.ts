import { Context, Effect, Schema } from "effect"
import type { Query } from "@adeptus/core"
import type { Profile } from "../domain/data"

/** Public inventory reads can go straight to the API. The browser uses its own origin for the bag. */
export class Transport extends Context.Service<
  Transport,
  {
    readonly origin: string
    readonly bagOrigin?: string
    readonly publicProfile?: () => Profile
    readonly cookie?: string
  }
>()("supply/Transport") {}

export class SupplyError extends Schema.TaggedError<SupplyError>()("SupplyError", {
  status: Schema.Int,
  message: Schema.String,
}) {}

export const request = Effect.fn("Supply.request")(function* <A>(
  path: string,
  schema: Schema.Codec<A, unknown>,
  init: RequestInit,
  query?: Query.Fetch,
) {
  const transport = yield* Transport
  const value = yield* Effect.tryPromise({
    try: async (signal) => {
      const headers = new Headers(init.headers)
      const bag = path === "/api/cart"
      const url = new URL(path, bag ? (transport.bagOrigin ?? transport.origin) : transport.origin)
      const publicProfile = !bag && transport.publicProfile?.()
      if (publicProfile && publicProfile !== "real") url.searchParams.set("network", publicProfile)
      if (transport.cookie && (bag || !transport.publicProfile)) headers.set("cookie", transport.cookie)
      const response = await fetch(url, {
        ...init,
        headers,
        ...(query && query.cache !== "default" && { cache: query.cache }),
        credentials: transport.publicProfile && !bag ? "omit" : "same-origin",
        redirect: "manual",
        signal: query ? AbortSignal.any([signal, query.signal]) : signal,
      })
      const body = await response.json()
      if (!response.ok)
        throw new SupplyError({ status: response.status, message: String(body.error ?? response.statusText) })
      query?.respond(response)
      return body
    },
    catch: (error) =>
      error instanceof SupplyError
        ? error
        : new SupplyError({ status: 503, message: "The shop could not reach the inventory service." }),
  })
  return yield* Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError(
      () => new SupplyError({ status: 502, message: "The inventory service returned an unreadable response." }),
    ),
  )
})
