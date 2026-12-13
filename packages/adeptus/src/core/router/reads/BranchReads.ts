import { Array as Arr, Boolean as Bool, Clock, Context, Effect, FiberSet, Layer, Option, Result, Schema } from "effect"
import * as Query from "../../query/Query"
import { fromPorts, remainingAt } from "../../store/Store"
import { EngineConfig } from "../Config"
import { ScreenState } from "../screen/Screens"
import { KeyReads } from "./Loads"
import { ScreenResources } from "../resources/Resources"
import * as RefreshReads from "../resources/RefreshReads"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { inputsOfRead } from "../../cache/CacheContract"
import type { CacheRead, DataKey } from "../../store/Store"
import { dataKeyOf } from "./Addresses"
import { keepShown } from "../Background"
import { asLoadError } from "../screen/Failures"
import { contractAt, queryAt } from "./Queries"
import type { LevelRead } from "./Shapes"
import { loadedAgain } from "../screen/Parts"
import type { Started } from "../resources/Resources"
import type { Restored } from "../history/EntryRetention"
import type { Found, LayoutScreen } from "../screen/State"

/** Report the inputs that belong to the very answer used to draw this level. */
export const levelRead = (routeId: LevelRead["routeId"], key: LevelRead["key"], answer: CacheRead): LevelRead => ({
  routeId, key, data: answer.data, keep: answer.keep, storable: answer.storable, version: answer.version, lifetime: answer.lifetime, at: answer.at, builtFrom: answer.builtFrom,
  ...(answer.keep ? {} : { inputs: inputsOfRead(answer) }),
})

export interface BranchRead {
  readonly layouts: ReadonlyArray<Found>
  readonly found: Found
  readonly url: URL
  readonly first: boolean
  readonly formData: Option.Option<FormData>
  readonly keys: Set<string>
  readonly received: (key: string) => void
  readonly pageForce: boolean
  readonly layoutForce: (layout: Found) => boolean
  /** What the history entry kept of this screen, drawn stale instead of read. */
  readonly restored: Option.Option<Restored>
}

/** Marks provisional `CacheRead` answers projected by `Query.placeholder` so `Arrivals`
 * transitions the screen to `Failed` if background confirmation fails. */
const placeholderAnswers = new WeakSet<CacheRead>()
export const isPlaceholderAnswer = (answer: CacheRead): boolean => placeholderAnswers.has(answer)

/** Load a page and its layouts concurrently, keeping each result and resource bound to its match. */
export const make = Effect.fnUntraced(function*() {
  const { delivers } = yield* EngineConfig
  const store = yield* fromPorts
  const { screenFibers } = yield* ScreenState
  const { read } = yield* KeyReads
  const { startResources, bindResources, acceptRead, shownOver } = yield* ScreenResources
  const { first: shippedFirst, hasReservations } = yield* ShippedAnswers
  const clock = yield* Clock.Clock
  const beginRefresh = (yield* RefreshReads.make)([])

  const peekInStore: Query.PlaceholderPeek = (otherQuery, otherArgs) => {
    const otherKey = Query.keyOf(otherQuery.definition, otherArgs)
    if (otherKey === null) return Option.none()
    return Option.flatMap(store.peek(otherKey), (held) =>
      Schema.decodeUnknownOption(Schema.toType(otherQuery.definition.success))(held.data))
  }

  const placeholderFor = (at: Found, url: URL, force: boolean, formData: Option.Option<FormData>): Option.Option<CacheRead> => {
    if (!delivers || force || Option.isSome(formData)) return Option.none()
    const key = dataKeyOf(at, url)
    if (Option.isSome(store.peek(key))) return Option.none()
    return Option.flatMap(queryAt(at, url), (query) => {
      if (query.source.definition.whenStale === "wait") return Option.none()
      return Option.map(query.placeholder(peekInStore), (data): CacheRead => {
        const answer: CacheRead = {
          data,
          source: "stale-cache",
          keep: false,
          storable: false,
          lifetime: { freshFor: 0, usableFor: 0 },
          at: 0,
          builtFrom: [],
        }
        placeholderAnswers.add(answer)
        return answer
      })
    })
  }
  const loadChain = Effect.fn("Router.loadChain")(function*(branch: BranchRead) {
    const { layouts, found, url, first, keys, pageForce, layoutForce } = branch
    const pageKey = dataKeyOf(found, url)
    // A level and any resource using the same aged SSR answer share its
    // revalidation, including when no client cache retains the result.
    const revalidations = new Map<DataKey, RefreshReads.RefreshRead>()
    /** One level's read, with its resources started as soon as its data is here.
     * On the first screen, what a server's render shipped stands for it: its data as
     * fresh, and its failure for every level that reads it (a layout and its page
     * under one key), on that screen only: a retry or the next visit loads. */
    const reading = (at: Found, formData: Option.Option<FormData>, force: boolean, early: Started) => {
      const key = dataKeyOf(at, url)
      // The server's own answer: what it drew this screen with, even on a reload of
      // the document (a new document, a new render). A form posted is not it.
      const asked = first ? contractAt(at, url) : Option.none()
      const shipped = Option.flatMap(asked, (query) => Option.map(shippedFirst.onceOf(key, query), (answer) =>
        ({ ...answer, schema: query.source.definition.success })))
      return Effect.result(
        Option.match(Option.flatMap(asked, (query) => shippedFirst.failureOf(key, query, at.route.id)), {
          onSome: (failure) => Effect.fail(failure),
          onNone: () =>
            Option.match(Option.filter(shipped, () => Option.isNone(formData)), {
              onSome: ({ value, storable, lifetime, at: told, schema, staleOnArrival }) => store.claim(key, schema.ast, schema).pipe(
                Effect.as<CacheRead>({
                  data: value, keep: false, storable, lifetime, at: told, builtFrom: [],
                  source: storable && !staleOnArrival && remainingAt(lifetime, told, clock.currentTimeMillisUnsafe()).freshFor === 0
                    ? "stale-cache" : "network",
                }),
                Effect.catchCause(asLoadError(at.route.id)),
              ),
              onNone: () =>
                // What memory holds of the key is as new as the entry's, or newer: the
                // entry is drawn only where there is nothing else to draw.
                Option.match(Option.filter(branch.restored, (restored) =>
                  restored.key === key && !force && Option.isNone(formData) && Option.isNone(store.peek(key))), {
                  onSome: (restored) => Effect.succeed(restored.answer),
                  onNone: () =>
                    Option.match(placeholderFor(at, url, force, formData), {
                      onSome: Effect.succeed,
                      onNone: () => read(at, url, formData, force),
                    }),
                }),
            }),
        }),
      ).pipe(
        Effect.map(Result.map((answer): CacheRead =>
          Bool.match(answer.source === "stale-cache" && Option.exists(asked, (query) =>
            shippedFirst.answersFirstRead(key, query, answer.data)), {
            onTrue: () => ({ ...answer, source: "cache" as const }),
            onFalse: () => answer,
          })
        )),
        Effect.tap(Result.match({
          onFailure: () => Effect.void,
          onSuccess: (answer) => {
            branch.received(key)
            const start = () => startResources(at, url, answer.data, early)
            const stale = answer.source === "stale-cache" && !revalidations.has(key) &&
              (Option.isSome(shipped) || Option.exists(asked, (query) => shippedFirst.wasShipped(key, query)))
            return Bool.match(stale, {
              onFalse: start,
              onTrue: () => Effect.flatMap(beginRefresh, (refresh) => {
                // A sibling may have installed this same key while the refresh was created.
                revalidations.set(key, revalidations.get(key) ?? refresh)
                return start()
              }),
            })
          },
        })),
      )
    }

    /** A layout whose data is here: its part of the screen, and what starts once
     * it is drawn (a no-store result has no cache notification to replay, so each
     * resource starts only once its layout can receive the result). */
    const layoutLevel = Effect.fnUntraced(function*(layout: Found, answer: CacheRead, early: Started) {
      const key = dataKeyOf(layout, url)
      // Drawn with the changes still pending over it: never the base first.
      const data = yield* shownOver(key, answer.data)
      const { resources, loads } = yield* bindResources(layout, url, data, Option.none(), early)
      const screen: LayoutScreen = {
        routeId: layout.route.id, key, params: layout.params, search: layout.search, data, resources,
        scoped: layout.route.guards.length > 0,
      }
      // Loaded again behind it when stale; the cache's change reaches the layout.
      const again = Bool.match(loadedAgain[answer.source], {
        onTrue: () => {
          const job = read(layout, url, Option.none(), true)
          return [keepShown(Effect.flatMap(revalidations.get(key)?.read(key, job) ?? job,
            (answer) => acceptRead(layout, url, Option.none(), answer)))]
        },
        onFalse: () => [],
      })
      return { screen, jobs: [...loads, ...again] }
    })

    const early: Started = {
      initialReads: yield* Bool.match(first && hasReservations(), {
        onTrue: () => Effect.asSome(beginRefresh),
        onFalse: () => Effect.succeedNone,
      }),
      loads: new Map(),
      revalidations,
      keys, received: branch.received,
      kept: Option.match(branch.restored, { onNone: () => new Map(), onSome: (restored) => restored.resources }),
    }
    const [layoutReads, pageRead] = yield* Effect.all([
      Effect.forEach(
        layouts,
        // A layout under the page's own key reads it as the page does: from the store too.
        (layout) =>
          Effect.map(reading(layout, Option.none(), layoutForce(layout), early), Result.mapBoth({
            onSuccess: (answer) => ({ layout, answer }),
            onFailure: (error) => ({ at: layout, error }),
          })),
        { concurrency: "unbounded" },
      ),
      reading(found, branch.formData, pageForce, early),
    ], { concurrency: "unbounded" })
    // The layouts that loaded, down to the first that did not.
    const loaded = Arr.takeWhile(layoutReads, Result.isSuccess)
    const levels = yield* Effect.forEach(loaded, ({ success }) => layoutLevel(success.layout, success.answer, early))
    return {
      /** The read each layout drawn was drawn with. */
      reads: loaded.map(({ success: { layout, answer } }) => levelRead(layout.route.id, dataKeyOf(layout, url), answer)),
      held: levels.map((level) => level.screen),
      startLayouts: Effect.forEach(levels.flatMap((level) => level.jobs), (job) => FiberSet.run(screenFibers, job), { discard: true }),
      early,
      // A layout under the same key may have been the read that found it in the
      // store; the page then says where its data came from, not that memory had it.
      storedByLayout: Arr.getSuccesses(layoutReads).some(({ layout, answer }) => answer.source === "stored" && dataKeyOf(layout, url) === pageKey),
      /** The page's data, or the first level that failed, outermost first. */
      outcome: Option.match(Arr.findFirst(layoutReads, Result.isFailure), {
        onSome: (broken) => Result.fail(broken.failure),
        onNone: () => Result.mapError(pageRead, (error) => ({ at: found, error })),
      }),
    }
  })
  return { loadChain }
})

/** A destination's branch read: its page and layouts at once, each bound to its match. */
export class ChainReads extends Context.Service<ChainReads, Effect.Success<ReturnType<typeof make>>>()("adeptus/router/ChainReads") {}

export const layer = Layer.effect(ChainReads, make())

/** What a branch's read comes to: its layouts held, its page's outcome, and what starts once it shows. */
export type ChainLoaded = Effect.Success<ReturnType<ChainReads["Service"]["loadChain"]>>
