/**
 * How a first screen ends on the server besides its data: the status it answers with,
 * and what it has beyond its data (nothing, its failure, or its resources' states and
 * the entries that ship now and later).
 */
import { Array as Arr, Data, Effect, Match, Option } from "effect"
import type { DataKey, RouteId } from "../../core/Ids"
import type { ServerPayload, ShippedEntry } from "../../core/ServerPayload"
import { Screen, type FailedScreen } from "../../core/router/screen/State"
import { declaredStatus } from "../../core/ErrorStatus"
import type { Pending } from "./LateRead"
import type { PreparedEntry } from "./PayloadTiming"
import { entryOf, failureOf, type Queried, SPENT } from "./RenderPayload"
import type { ResourceStates } from "./RenderScreen"

/** A screen's status when the app says none. */
const defaults: { readonly [Kind in ServerPayload["screen"]]: number } = {
  NotFound: 404,
  Invalid: 400,
  Failed: 500,
  Loading: 200,
  Ready: 200,
}

interface Failure {
  readonly level: Queried
  readonly error: (typeof FailedScreen.Type)["error"]
}

/** The same level owns both the HTTP status and the error's wire contract. */
export const failureAt = (screen: typeof Screen.Type, branch: ReadonlyArray<Queried>): Option.Option<Failure> =>
  Option.flatMap(Option.liftPredicate(screen, Screen.isAnyOf(["Failed"])), ({ error }) =>
    Option.map(
      Arr.findFirst(branch, ({ at }) => at.route.id === error.routeId),
      (level) => ({ level, error }),
    ),
  )

/** A load's failure its contract declares answers with its schema's status (or 422);
 * any other, a defect included, is the server's error. */
const statusOfFailure = ({ level, error }: Failure) =>
  Match.value(error).pipe(
    Match.tag("LoadFailed", (failure) => declaredStatus(level.query.source.definition.error, failure.error)),
    Match.orElse(() => Option.none<number>()),
  )

export const statusOf = (
  kind: ServerPayload["screen"],
  failure: Option.Option<Failure>,
  override: Option.Option<number>,
) =>
  Option.getOrElse(
    Option.orElse(override, () => Option.flatMap(failure, statusOfFailure)),
    () => defaults[kind],
  )

/** What a first screen has besides its data: nothing the server draws (it is loading,
 * or its address is none of a route's), the failure of its load, or the states of its
 * resources, with the entries shipped now and those that follow. */
export type Beyond = Data.TaggedEnum<{
  Nothing: {}
  Failed: { readonly entry: Option.Option<ShippedEntry> }
  Resources: {
    readonly states: ReadonlyMap<RouteId, ResourceStates>
    readonly entries: ReadonlyArray<PreparedEntry>
    readonly pending: ReadonlyArray<Pending>
  }
}>
export const Beyond = /*#__PURE__*/ Data.taggedEnum<Beyond>()

/** Ship declared failures through their own codec, and defects as bare markers. */
export const failedScreen = (
  failure: Option.Option<Failure>,
  keyAt: (level: Queried) => DataKey,
): Effect.Effect<Beyond> =>
  Option.match(failure, {
    onNone: () => Effect.succeed(Beyond.Failed({ entry: Option.none() })),
    onSome: ({ level, error }) =>
      Effect.map(
        Match.valueTags(error, {
          LoadFailed: ({ error }) => failureOf(level.query, error),
          LoadDefect: ({ routeId, cause }) =>
            Effect.as(
              Effect.logError("The server could not load route " + routeId, cause),
              Option.some<ShippedEntry["result"]>({ _tag: "Defect" }),
            ),
          ViewUnavailable: () => Effect.succeedNone,
        }),
        (result) =>
          Beyond.Failed({ entry: Option.map(result, (value) => entryOf(keyAt(level), level.query, SPENT, value, [])) }),
      ),
  })

export const nothingMore: Effect.Effect<Beyond> = /*#__PURE__*/ Effect.succeed(Beyond.Nothing())

export const sameKey = (a: Pick<ShippedEntry, "key">, b: Pick<ShippedEntry, "key">) => a.key === b.key
