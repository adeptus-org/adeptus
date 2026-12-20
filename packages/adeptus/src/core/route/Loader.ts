import { Boolean as Bool, Effect, Match, Option, Predicate, Result, Schema } from "effect"
import { constVoid } from "effect/Function"
import { checked } from "../ResultContract"
import { Redirect } from "./Redirect"
import { entryKey } from "../query/Key"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { Prepared, Source } from "./Queries"
import type { DirectLoad, ErasedLoad, ErasedSpec, LoadContext } from "./Spec"

// Snapshot inherited methods too. Hot replacement compares the original
// functions by source, so bind the receiver only where each method runs.
const snapshot = (run: ErasedLoad["run"], receiver: ErasedLoad | undefined, ssr: boolean | undefined, self: object) =>
  Object.freeze({
    run,
    invoke: (context: LoadContext) => run.call(self, context),
    receiver,
    key: receiver?.key,
    tags: receiver?.tags,
    success: receiver?.success,
    error: receiver?.error ?? Bool.match(ssr === true, { onTrue: () => Schema.Never, onFalse: () => undefined }),
    staleTime: receiver?.staleTime,
    freshness: receiver?.freshness,
  })

// A class with static loader methods is also a function at runtime.
const configured = (load: NonNullable<ErasedSpec["load"]>): load is ErasedLoad =>
  Predicate.hasProperty(load, "run") && Predicate.isFunction(load.run)

/** Collapse the shorthand once, before the router prepares any addresses. */
export const options = (load: ErasedSpec["load"], owner: object, ssr: boolean | undefined) =>
  Match.value(load).pipe(
    Match.when(undefined, () => undefined),
    Match.when(configured, (loader) => snapshot(loader.run, loader, ssr, loader)),
    Match.orElse((run) => snapshot(run, undefined, ssr, owner)),
  )

export type Options = ReturnType<typeof snapshot>

/** Both the router and direct consumers see the decoded side of the same
 * contract. A redirect is control flow, never a serialized domain failure. */
const execute = (loader: Options, context: LoadContext) =>
  loader.invoke(context).pipe(
    Effect.catch((failure) =>
      Option.match(
        Option.filter(Option.fromUndefinedOr(loader.error), () => !Schema.is(Redirect)(failure)),
        {
          onNone: () => Effect.fail(failure),
          onSome: (codec) => Effect.flatMap(checked("loader", "error", codec, failure), Effect.fail),
        },
      ),
    ),
    Effect.flatMap((data) =>
      Option.match(Option.fromUndefinedOr(loader.success), {
        onNone: () => Effect.succeed(data),
        onSome: (codec) => checked("loader", "success", codec, data),
      }),
    ),
  )

/** Only the real execution supplies HTTP capabilities and cancellation. */
const fetch = (query: AnyRouteQuery, { signal, cache, respond }: LoadContext) => query.fetch({ signal, cache, respond })

/** A router read uses the query prepared for this match. */
export const runLoader = (prepared: Prepared, context: LoadContext) =>
  Result.match(prepared, {
    onFailure: Effect.fail,
    onSuccess: (source) =>
      Match.valueTags(source, {
        Empty: () => Effect.succeed(null),
        Effect: ({ loader }) => execute(loader, context),
        Query: ({ query }) => fetch(query, context),
      }),
  })

/** Direct calls to a descriptor don't have a router or a prepared match. */
export const direct = (source: Source) => (input: DirectLoad) =>
  Effect.suspend(() => {
    const { params, search, url, signal, cache = "default", formData = null, respond = constVoid } = input
    const context = { params, search, url, signal, cache, formData, respond }
    return Match.valueTags(source, {
      Empty: () => Effect.succeed(null),
      Effect: ({ loader }) => execute(loader, context),
      Query: ({ query }) => {
        const asked = query({ params, search, url })
        return Effect.flatMap(Effect.orDie(entryKey(asked.source.definition, asked.args)), () => fetch(asked, context))
      },
    })
  })
