import { Cause, Clock, Effect, Exit, Match, Option } from "effect"
import { inputsOfRead } from "../../core/cache/CacheContract"
import type { LoadError } from "../../core/errors"
import type { OmissionReason } from "../../core/journal/Event"
import type { DataKey, RouteId } from "../../core/Ids"
import { allowsNoStore, type AnyRouteQuery } from "../../core/query/RouteQuery"
import type { ResourceState } from "../../core/route/Route"
import { resourceFailure } from "../../core/router/screen/Failures"
import type { LateEntry } from "../../core/ServerPayload"
import type { CacheRead } from "../../core/store/Store"
import { entryAt } from "./PayloadTiming"
import { observations, publicEntry } from "./PayloadDependencies"
import { encodedSuccess, entryOf, failureOf, shipped, SPENT } from "./RenderPayload"

/** A resource of the first screen that the server loads: a query's entry. */
export interface Pending {
  readonly bindings: ReadonlyArray<{ readonly routeId: RouteId; readonly name: string; readonly query: AnyRouteQuery }>
  readonly key: DataKey
  readonly query: AnyRouteQuery
  /** Elapsed milliseconds for reads already started alongside the route. */
  readonly elapsed: () => number | undefined
  /** The original read, or a read through the same mounted branch and its services. */
  readonly read: Effect.Effect<CacheRead, typeof LoadError.Type>
}

type DrawState = (routeId: RouteId, query: AnyRouteQuery) => Effect.Effect<ResourceState<unknown, unknown>>
type LateAnswer = {
  readonly entry: (now: number) => LateEntry["entry"]
  readonly state: Option.Option<DrawState>
}

const ready = (value: unknown, entry: LateAnswer["entry"]): LateAnswer => ({
  entry,
  state: Option.some(() => Effect.succeed({ _tag: "Ready" as const, value })),
})

/** Authorize before encoding or drawing. A deliberate omission has no
 * renderable state. A codec failure is reported separately. */
export const prepareLate = /*#__PURE__*/ Effect.fnUntraced(function* (
  pending: Pending,
  disclosed: ReadonlySet<string>,
) {
  const { key, query } = pending
  const start = yield* Clock.monotonicTimeNanos
  const read = yield* Effect.exit(pending.read)
  const serverMillis = pending.elapsed() ?? Number(((yield* Clock.monotonicTimeNanos) - start) / 1_000_000n)
  const spent = { key, query: query.source.definition.name, lifetime: SPENT }
  const omitted = (reason: typeof OmissionReason.Type): LateAnswer => ({
    entry: () => ({ ...spent, result: { _tag: "Omitted", reason } }),
    state: Option.none(),
  })

  const result = yield* Exit.match(read, {
    onSuccess: (answer) =>
      Match.value(answer).pipe(
        Match.when({ storable: true }, () =>
          Effect.map(
            shipped(key, query, answer),
            Option.map(({ entry, data }) => ready(data, (now) => publicEntry(entryAt(entry, now), disclosed))),
          ),
        ),
        // Each SSR binding must authorize disclosure of a shared private value.
        Match.when(
          () => allowsNoStore(query) && pending.bindings.every((binding) => allowsNoStore(binding.query)),
          () =>
            Effect.map(
              encodedSuccess(query, answer.data),
              Option.map((value) =>
                ready(answer.data, () => ({
                  ...spent,
                  result: { _tag: "Once", value, ...observations(inputsOfRead(answer), disclosed) },
                })),
              ),
            ),
        ),
        Match.orElse(() => Effect.succeedSome(omitted("no-store"))),
      ),
    onFailure: (cause) =>
      Option.match(Cause.findErrorOption(cause), {
        onNone: () => Effect.failCause(cause),
        onSome: (failure) =>
          Match.valueTags(failure, {
            LoadDefect: (defect) => Effect.failCause(defect.cause),
            LoadFailed: ({ error }) =>
              Effect.map(
                failureOf(query, error),
                Option.map((result): LateAnswer => ({
                  entry: () => entryOf(key, query, SPENT, result, []),
                  state: Option.some((routeId, reader) =>
                    Effect.map(resourceFailure(error, routeId, reader.source.definition), (error) => ({
                      _tag: "Failed" as const,
                      error,
                    })),
                  ),
                })),
              ),
          }),
      }),
  })
  return { serverMillis, result: Option.getOrElse(result, () => omitted("encode")) }
})
