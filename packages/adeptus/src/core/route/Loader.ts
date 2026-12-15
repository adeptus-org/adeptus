import { Effect, Match, Result } from "effect"
import { constVoid } from "effect/Function"
import { entryKey } from "../query/Key"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { Prepared, Source } from "./Queries"
import type { DirectLoad, LoadContext } from "./Spec"

/** Only the real execution supplies HTTP capabilities and cancellation. */
const fetch = (query: AnyRouteQuery, { signal, cache, respond }: LoadContext) => query.fetch({ signal, cache, respond })

/** A router read uses the query prepared for this match. */
export const runLoader = (prepared: Prepared, context: LoadContext) =>
  Result.match(prepared, {
    onFailure: Effect.fail,
    onSuccess: (source) =>
      Match.valueTags(source, {
        Effect: ({ load }) => load(context),
        Query: ({ query }) => fetch(query, context),
      }),
  })

/** Direct calls to a descriptor don't have a router or a prepared match. */
export const direct = (source: Source) => (input: DirectLoad) =>
  Effect.suspend(() => {
    const { params, search, url, signal, cache = "default", formData = null, respond = constVoid } = input
    const context = { params, search, url, signal, cache, formData, respond }
    return Match.valueTags(source, {
      Effect: ({ load }) => load(context),
      Query: ({ query }) => {
        const asked = query({ params, search, url })
        return Effect.flatMap(Effect.orDie(entryKey(asked.source.definition, asked.args)), () => fetch(asked, context))
      },
    })
  })
