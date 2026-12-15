import { Match, Option, Schema } from "effect"
import { tagOf } from "../../query/Key"
import { bindingOf } from "../../route/Queries"
import { isDecoded } from "../../route/Route"
import type { DecodedMatch } from "../../route/Route"
import type { AnyRouteQuery } from "../../query/RouteQuery"
import type { Codec } from "../../store/Store"
import type { Found, FoundChain } from "../screen/State"

// What a route's address reads: its query, the query's tags, the contracts its value is
// kept with, and the levels of a chain that load. Pure: no service, no store.

/** What a query's entry answers to besides its key: the query, and its own tags. */
export const queryTags = (asked: Pick<AnyRouteQuery, "source" | "tags">): ReadonlyArray<string> => [
  tagOf(asked.source.definition.name),
  ...asked.tags(),
]

export const answerTags = (asked: DataContract, value: unknown): ReadonlyArray<string> =>
  Match.value(asked).pipe(
    Match.when(
      (contract) => "loaderTags" in contract,
      ({ loaderTags }) => loaderTags(value),
    ),
    Match.orElse(queryTags),
  )

/** Serialization requires a codec and tags, never a fetcher. A plain load keeps
 * its own key and freshness even when it can travel with the document. */
export type DataContract = Pick<AnyRouteQuery, "source"> &
  (Pick<AnyRouteQuery, "tags"> | { readonly loaderTags: (data: unknown) => ReadonlyArray<string> })

export const contractAt = (found: DecodedMatch): Option.Option<DataContract> => {
  const { route, params, search } = found
  return Option.match(Option.fromUndefinedOr(route.transport), {
    onNone: () => queryAt(found),
    onSome: (transport) =>
      Option.some<DataContract>({
        source: {
          definition: {
            name: `router/loader/${route.id}`,
            args: Schema.Never,
            ...transport,
            staleMillis: route.staleMillis,
            freshness: route.freshness,
            whenStale: "draw",
          },
        },
        loaderTags: (data) => route.tagsOf(params, data, search),
      }),
  })
}

/** The query an address of a route reads, if the route reads one. */
export const queryAt = (found: DecodedMatch) => Option.map(bindingOf(found.prepared), ({ query }) => query)
/** The contract for the value, including ordinary routes that opt into sharing a memory key. */
export const dataCodecOf = (found: Found): Option.Option<Codec> =>
  Option.orElse(
    Option.map(queryAt(found), (asked) => asked.source.definition.success),
    () => Option.fromUndefinedOr(found.route.dataSchema),
  )
/** Query values may also be kept in the Store backing this router. */
export const storageCodecOf = (found: Found): Option.Option<Codec> =>
  Option.map(queryAt(found), (asked) => asked.source.definition.success)
/** A history entry can restore the value only where the route opted into snapshots. */
export const persistedCodecOf = (found: Found): Option.Option<Codec> =>
  Option.filter(storageCodecOf(found), () => found.route.persists)

/** The levels of a chain that load, outermost first: none if its page's address does not decode. */
export const branchOf = (chain: FoundChain): Option.Option<ReadonlyArray<Found>> =>
  Option.map(Option.liftPredicate(chain.page, isDecoded), (page) => [...chain.layouts, page])
