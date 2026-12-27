import { Array as Arr, Boolean as Bool, Clock, Context, Effect, Fiber, Option, Result, Schema } from "effect"
import * as Query from "../../query/Query"
import { keyOf } from "../../query/Key"
import { RETRIED_LOAD_AGE, Visit } from "../../loads/Producers"
import { fromPorts, remainingAt } from "../../store/Store"
import { EngineConfig } from "../Config"
import { ScreenState } from "../screen/Screens"
import { KeyReads } from "./Loads"
import { ScreenResources } from "../resources/Resources"
import { RefreshPolicy } from "../resources/Refreshes"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { inputsOfRead } from "../../cache/CacheContract"
import type { CacheRead, DataKey } from "../../store/Store"
import { dataKeyOf } from "./Addresses"
import { asLoadError, resourceAnswer } from "../screen/Failures"
import { contractAt, queryAt } from "./Queries"
import type { BranchAnswer, LevelRead } from "./Shapes"
import { loadedAgain } from "../screen/Parts"
import type { Started } from "../resources/ResourceStart"
import { ResourceStart } from "../resources/ResourceStart"
import { PendingChanges } from "../actions/PendingChanges"
import type { Restored } from "../history/EntryRetention"
import type { Found, LayoutScreen, LoadErrorData, Source } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

/** Report the inputs that belong to the very answer used to draw this level. */
export const levelRead = (routeId: LevelRead["routeId"], key: LevelRead["key"], answer: BranchAnswer): LevelRead => ({
  routeId,
  key,
  data: answer.data,
  storable: answer.storable,
  version: answer.version,
  lifetime: answer.lifetime,
  at: answer.at,
  inputs: inputsOfRead(answer),
})

export interface BranchRead {
  readonly layouts: ReadonlyArray<Found>
  readonly found: Found
  readonly url: URL
  readonly first: boolean
  readonly formData: Option.Option<FormData>
  readonly keys: Set<string>
  /** A read of the destination received now. */
  readonly received: (key: string) => Effect.Effect<void>
  readonly afterAction: boolean
  readonly revalidateInputs: boolean
  readonly pageForce: boolean
  readonly layoutForce: (layout: Found) => boolean
  /** What the history entry kept of this screen, drawn stale instead of read. */
  readonly restored: Option.Option<Restored>
  readonly entryState: unknown
}

/** A layout of a branch read and held, with what starts once it shows. */
export interface LayoutLevel {
  readonly screen: LayoutScreen
  readonly jobs: ReadonlyArray<Effect.Effect<void>>
  readonly layout: Found
  readonly source: Source
}

/** The level whose read failed, outermost first, and what it failed with. */
export interface LevelFailure {
  readonly at: Found
  readonly error: LoadErrorData
}

/** What a branch's read comes to: its layouts held, its page's outcome, and what starts once it shows. */
export interface ChainLoaded {
  /** The read each layout drawn was drawn with. */
  readonly reads: ReadonlyArray<LevelRead>
  readonly held: ReadonlyArray<LayoutScreen>
  /** Confirmation starts only once a failure can be drawn at this level. */
  readonly recheck: ReadonlyArray<LayoutLevel>
  readonly startLayouts: Effect.Effect<void>
  readonly early: Started
  /** Whether a layout under the page's own key found it in the store. */
  readonly storedByLayout: boolean
  /** The page's data, or the first level that failed, outermost first. */
  readonly outcome: Result.Result<BranchAnswer, LevelFailure>
}

/** A destination's branch read: its page and layouts at once, each bound to its match. */
export interface Chains {
  readonly loadChain: (branch: BranchRead) => Effect.Effect<ChainLoaded>
}

/** Load a page and its layouts concurrently, keeping each result and resource bound to its match. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { server } = yield* EngineConfig
  const delivers = Option.isNone(server)
  const store = yield* fromPorts
  const { behindScreen } = yield* ScreenState
  const { read } = yield* KeyReads
  const { bindResources } = yield* ScreenResources
  const { startResources } = yield* ResourceStart
  const { shownOver } = yield* PendingChanges
  const { first: shippedFirst, hasReservations } = yield* ShippedAnswers
  const clock = yield* Clock.Clock
  const { start: newRefresh } = yield* RefreshPolicy

  const peekInStore: Query.PlaceholderPeek = (otherQuery, otherArgs) => {
    const otherKey = keyOf(otherQuery.definition, otherArgs)
    if (otherKey === null) return Option.none()
    return Option.flatMap(store.peek(otherKey), (held) =>
      Schema.decodeUnknownOption(Schema.toType(otherQuery.definition.success))(held.data),
    )
  }

  const placeholderFor = (
    at: Found,
    key: DataKey,
    force: boolean,
    formData: Option.Option<FormData>,
  ): Option.Option<BranchAnswer> =>
    queryAt(at).pipe(
      Option.filter(
        (query) =>
          delivers &&
          !force &&
          Option.isNone(formData) &&
          query.source.definition.whenStale !== "wait" &&
          Option.isNone(store.peek(key)),
      ),
      Option.flatMap((query) => query.placeholder(peekInStore)),
      Option.map((data): BranchAnswer => ({
        data,
        source: "placeholder",
        keep: false,
        storable: false,
        lifetime: { freshFor: 0, usableFor: 0 },
        at: 0,
        builtFrom: [],
      })),
    )
  const loadChain = Effect.fn("Router.loadChain", { captureStackTrace: false })(function* (branch: BranchRead) {
    const { layouts, found, url, first, keys, pageForce, layoutForce } = branch
    const pageKey = dataKeyOf(found, url)
    // A level and any resource using the same aged SSR answer share its
    // revalidation, including when no client cache retains the result.
    const revalidations = new Set<DataKey>()
    const afterAction = yield* Bool.match(branch.afterAction, {
      onTrue: () => Effect.asSome(newRefresh([], branch.revalidateInputs)),
      onFalse: () => Effect.succeedNone,
    })
    /** Whether these levels, outermost first, read with the same services: no level below the
     * first gives its own. A query may answer otherwise with others, or say otherwise how
     * long its answer lasts. */
    const sameServices = (group: ReadonlyArray<Found>) => {
      const levels = [...layouts, found]
      const reads = (level: Found) => group.includes(level)
      const below = levels.slice(levels.findIndex(reads) + 1, levels.findLastIndex(reads) + 1)
      return below.every((level) => Option.isNone(level.route.provides))
    }
    // A redirect declares all its levels up front, and so does a document. Start each
    // explicit query once, with this navigation's lifetime. Free loaders still run independently.
    const sharing = Option.match(afterAction, {
      // The document ships one answer per key. Its cache may keep none, and then only a
      // read still running is joined: a second level would get an answer of its own.
      onNone: () =>
        Bool.match(first && !delivers, {
          onTrue: () =>
            Option.some({
              shares: (group: ReadonlyArray<Found>) => group.length > 1 && sameServices(group),
              force: false,
              start: (job: ReturnType<typeof read>) => job,
            }),
          onFalse: () => Option.none(),
        }),
      onSome: (refresh) => Option.some({ shares: () => true, force: true, start: refresh.read }),
    })
    const destinations = yield* Option.match(sharing, {
      onNone: () => Effect.succeed([]),
      onSome: ({ shares, force, start }) => {
        const levels = [...layouts, found].filter((level) => Option.isSome(queryAt(level)))
        const groups = Object.values(Arr.groupBy(levels, (level) => dataKeyOf(level, url)))
        return Effect.forEach(groups.filter(shares), (group) =>
          Effect.gen(function* () {
            const owner = Arr.lastNonEmpty(group)
            const key = dataKeyOf(owner, url)
            // Every recipient must claim its contract before a shared result can
            // reach its typed view, even if the group never hits the cache.
            const claims = Effect.forEach(
              group,
              (level) =>
                Option.match(queryAt(level), {
                  onNone: () => Effect.void,
                  onSome: ({ source }) => {
                    const codec = source.definition.success
                    return store.claim(key, codec.ast, codec)
                  },
                }),
              { discard: true },
            )
            const job = Effect.andThen(
              Effect.catchCause(claims, asLoadError(owner.route.id)),
              read(owner, url, owner === found ? branch.formData : Option.none(), force),
            )
            const fiber = yield* Effect.forkChild(start(job))
            return { group, key, fiber }
          }),
        )
      },
    })
    /** One level's read, with its resources started as soon as its data is here.
     * On the first screen, what a server's render shipped stands for it: its data as
     * fresh, and its failure for every level that reads it (a layout and its page
     * under one key), on that screen only: a retry or the next visit loads. */
    const reading = (at: Found, formData: Option.Option<FormData>, force: boolean, early: Started) => {
      const key = dataKeyOf(at, url)
      const destination = destinations.find(({ group }) => group.includes(at))
      // The server's own answer: what it drew this screen with, even on a reload of
      // the document (a new document, a new render). A form posted is not it.
      const asked = Bool.match(first, { onTrue: () => contractAt(at), onFalse: () => Option.none() })
      const shipped = Option.flatMap(asked, (query) =>
        Option.map(shippedFirst.onceOf(key, query), (answer) => ({
          ...answer,
          schema: query.source.definition.success,
        })),
      )
      return Effect.result(
        Option.match(
          Option.flatMap(asked, (query) => shippedFirst.failureOf(key, query, at.route.id)),
          {
            onSome: (failure) => Effect.fail(failure),
            onNone: () =>
              Option.match(
                Option.filter(shipped, () => Option.isNone(formData)),
                {
                  onSome: ({ value, storable, lifetime, at: told, schema, staleOnArrival }) =>
                    store.claim(key, schema.ast, schema).pipe(
                      Effect.as<CacheRead>({
                        data: value,
                        keep: false,
                        storable,
                        lifetime,
                        at: told,
                        builtFrom: [],
                        source:
                          storable &&
                          !staleOnArrival &&
                          remainingAt(lifetime, told, clock.currentTimeMillisUnsafe()).freshFor === 0
                            ? "stale-cache"
                            : "network",
                      }),
                      Effect.catchCause(asLoadError(at.route.id)),
                    ),
                  onNone: () =>
                    // What memory holds of the key is as new as the entry's, or newer: the
                    // entry is drawn only where there is nothing else to draw.
                    Option.match(
                      Option.filter(
                        branch.restored,
                        (restored) =>
                          restored.key === key && !force && Option.isNone(formData) && Option.isNone(store.peek(key)),
                      ),
                      {
                        onSome: (restored) => Effect.succeed(restored.answer),
                        onNone: () =>
                          Option.match(placeholderFor(at, key, force, formData), {
                            onSome: Effect.succeed,
                            onNone: () => {
                              const query = queryAt(at)
                              if (destination && Option.isSome(query)) {
                                return resourceAnswer(
                                  Fiber.join(destination.fiber),
                                  at.route.id,
                                  query.value.source.definition,
                                )
                              }
                              const job = read(at, url, formData, force, {
                                initial: Option.getOrUndefined(asked)?.source.definition,
                              })
                              return Option.match(early.afterAction, {
                                onNone: () => job,
                                onSome: (shared) => shared.read(job),
                              })
                            },
                          }),
                      },
                    ),
                },
              ),
          },
        ),
      ).pipe(
        Effect.map(
          Result.map((answer): BranchAnswer =>
            Bool.match(
              answer.source === "stale-cache" &&
                Option.exists(asked, (query) => shippedFirst.answersFirstRead(key, query, answer.data)),
              {
                onTrue: () => ({ ...answer, source: "cache" as const }),
                onFalse: () => answer,
              },
            ),
          ),
        ),
        Effect.tap(
          Result.match({
            onFailure: () => Effect.void,
            onSuccess: (answer) =>
              Effect.andThen(
                branch.received(key),
                Effect.suspend(() => {
                  if (
                    answer.source === "stale-cache" &&
                    (Option.isSome(shipped) || Option.exists(asked, (query) => shippedFirst.wasShipped(key, query)))
                  ) {
                    revalidations.add(key)
                  }
                  // A document registers each resource it starts, to ship its answer: it takes none from here.
                  return startResources(
                    at,
                    url,
                    answer.data,
                    early,
                    Option.isSome(afterAction) ? destination : undefined,
                  )
                }),
              ),
          }),
        ),
      )
    }

    /** A layout whose data is here: its part of the screen, and what starts once
     * it is drawn (a no-store result has no cache notification to replay, so each
     * resource starts only once its layout can receive the result). */
    const layoutLevel = Effect.fnUntraced(function* (layout: Found, answer: BranchAnswer, early: Started) {
      const key = dataKeyOf(layout, url)
      // Drawn with the changes still pending over it: never the base first.
      const data = yield* shownOver(key, answer.data)
      const { resources, loads } = yield* bindResources(layout, url, data, Option.none(), early)
      const screen: LayoutScreen = {
        routeId: layout.route.id,
        matchId: layout.matchId,
        key,
        params: layout.params,
        search: layout.search,
        data,
        resources,
        scoped: Option.isSome(layout.route.provides),
      }
      return { screen, jobs: loads, layout, source: answer.source }
    })

    const early: Started = {
      prepared: new Map(),
      // A redirected form cannot join reads that began before the mutation.
      afterAction,
      initialReads: yield* Bool.match(first && hasReservations(), {
        onTrue: () => Effect.asSome(newRefresh([])),
        onFalse: () => Effect.succeedNone,
      }),
      revalidations,
      keys,
      received: branch.received,
      entryState: branch.entryState,
    }
    const [layoutReads, pageRead] = yield* Effect.all(
      [
        Effect.forEach(
          layouts,
          // A layout under the page's own key reads it as the page does: from the store too.
          (layout) =>
            Effect.map(
              reading(layout, Option.none(), layoutForce(layout), early),
              Result.mapBoth({
                onSuccess: (answer) => ({ layout, answer }),
                onFailure: (error) => ({ at: layout, error }),
              }),
            ),
          { concurrency: "unbounded" },
        ),
        reading(found, branch.formData, pageForce, early),
      ],
      { concurrency: "unbounded" },
    )
    // The layouts that loaded, down to the first that did not.
    const loaded = Arr.takeWhile(layoutReads, Result.isSuccess)
    const levels = yield* Effect.forEach(loaded, ({ success }) => layoutLevel(success.layout, success.answer, early))
    return {
      /** The read each layout drawn was drawn with. */
      reads: loaded.map(({ success: { layout, answer } }) =>
        levelRead(layout.route.id, dataKeyOf(layout, url), answer),
      ),
      held: levels.map((level) => level.screen),
      /** Confirmation starts only once a failure can be drawn at this level. */
      recheck: levels.filter(({ source }) => loadedAgain[source]),
      startLayouts: Effect.forEach(
        levels.flatMap((level) => level.jobs),
        (job) => behindScreen(job),
        { discard: true },
      ),
      early,
      // A layout under the same key may have been the read that found it in the
      // store; the page then says where its data came from, not that memory had it.
      storedByLayout: Arr.getSuccesses(layoutReads).some(
        ({ layout, answer }) => answer.source === "stored" && dataKeyOf(layout, url) === pageKey,
      ),
      /** The page's data, or the first level that failed, outermost first. */
      outcome: Option.match(Arr.findFirst(layoutReads, Result.isFailure), {
        onSome: (broken) => Result.fail(broken.failure),
        onNone: () => Result.mapError(pageRead, (error) => ({ at: found, error })),
      }),
    }
  })
  return ChainReads.of({
    loadChain: (branch) =>
      Effect.suspend(() =>
        Effect.provideService(loadChain(branch), Visit, {
          replaces: clock.currentTimeMillisUnsafe() - RETRIED_LOAD_AGE,
        }),
      ),
  })
})

/** A destination's branch read: its page and layouts at once, each bound to its match. */
export class ChainReads extends /*#__PURE__*/ Context.Service<ChainReads, Chains>()("adeptus/router/ChainReads") {}

export const piece = /*#__PURE__*/ Wiring.piece(ChainReads, make())
