import { Array as Arr, Boolean as Bool, Clock, Context, Effect, Option, Predicate, Record as Rec, Struct } from "effect"
import { Navigation } from "../../Navigation"
import type { DataKey, ScreenId } from "../../Ids"
import type { MountedRoute } from "../../route/Route"
import { isRouteQuery } from "../../query/RouteQuery"
import type { CacheRead, Codec, Lifetime } from "../../store/Store"
import { address, dataKeyOf } from "../reads/Addresses"
import { decoded, encoded, ownState, STATE_KEY } from "./Entry"
import type { OwnState, Snapshot } from "./Entry"
import { persistedCodecOf, queryAt } from "../reads/Queries"
import { pageOf } from "../screen/Parts"
import { ResourceReading } from "../resources/ResourceReads"
import type { ResourceRead } from "../resources/ResourceReads"
import { ScreenState } from "../screen/Screens"
import { Lifetimes } from "../session/Generations"
import type { Found } from "../screen/State"
import * as Wiring from "../../effect/Wiring"

// What a route that persists (`persist: true`) keeps of its screen in its history
// entry, for the session that wrote it, and what a return to that entry draws from
// there. Only the history entry holds it: nothing of it goes through a cache, so it
// works the same whether the app keeps a cache or not.

/** An answer as the entry retains it: what it shows, whether anybody may keep it, and
 * the time it had left as it was read. */
export type Retained = Pick<CacheRead, "data" | "storable" | "lifetime" | "at">

/** What an entry kept of a screen, drawn again on a return to it: the page's data,
 * already stale, and its resources' values by the key each is read under now. */
export interface Restored {
  readonly key: DataKey
  readonly answer: CacheRead
  readonly resources: ReadonlyMap<string, unknown>
}

/** What a route that persists keeps of its screen in its history entry. */
export interface EntryRetention {
  /** Keeps a page's data in its entry, while that page of this screen shows the key. */
  readonly persistData: (
    found: Found,
    url: URL,
    screenId: ScreenId,
    key: DataKey,
    answer: Retained,
  ) => Effect.Effect<void>
  /** Keeps a resource's answer in the entry of the screen it was drawn on. */
  readonly persistResource: (
    route: MountedRoute,
    href: string,
    screenId: ScreenId,
    read: ResourceRead,
    name: string,
    answer: Retained,
  ) => Effect.Effect<void>
  /** What the entry kept for this address, for this session, if it decodes. */
  readonly fromEntry: (found: Found, url: URL, entryState: unknown) => Effect.Effect<Option.Option<Restored>>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const backend = yield* Navigation
  // The session the router draws data of now, the state, and how a resource is read.
  const { identity } = yield* Lifetimes
  const { now } = yield* ScreenState
  const { resourceRead } = yield* ResourceReading
  // The clock of the app, taken once: a snapshot's time is read against the clock
  // that wrote it, whatever fiber asks.
  const clock = yield* Clock.Clock
  /** Whether an entry's part of the router's was written for the session there is now. */
  const mine = (own: OwnState) => (own.identity ?? "") === identity()

  /** Merges into the router's part of the current entry's state, if that entry
   * is still the one at `href`. */
  const writeOwn = (href: string, patch: (own: OwnState) => Option.Option<OwnState>) =>
    Effect.gen(function* () {
      const entry = yield* backend.currentState
      const here = address(yield* backend.currentUrl)
      const own = ownState(entry)
      const next = Option.flatMap(
        Option.liftPredicate(href, (href) => here === href),
        // Another session's part of the entry is not this one's to build on.
        () => patch(Option.getOrElse(Option.liftPredicate(own, mine), (): OwnState => ({}))),
      )
      const base = Option.getOrElse(Option.liftPredicate(entry, Predicate.isObject), () => ({}))
      if (Option.isNone(next)) return
      // One the entry cannot keep (its limit, a value it cannot clone) takes the
      // router's part away instead: an older copy is never drawn in its place.
      const kept = yield* backend.setState({ ...base, [STATE_KEY]: { ...next.value, identity: identity() } })
      if (!kept)
        yield* backend.setState(Object.fromEntries(Object.entries(base).filter(([name]) => name !== STATE_KEY)))
    })

  /** When an answer may be drawn no more, by this clock, counted from when its lifetime
   * was told (an encoder's time is not added to it): `null` for as long as nothing replaces it. */
  const usableUntil = (answer: Retained): number | null =>
    Option.getOrNull(Option.map(Option.fromNullOr(answer.lifetime.usableFor), (left) => answer.at + left))

  // The latest answer asked to be written to each place of an entry (its data, or a
  // resource of it): one whose encoder ends after a later one was asked writes nothing.
  const latest = new Map<string, object>()

  /** Writes an answer to the entry, encoded with its schema, while the screen, the
   * entry and the session it was shown in are still there once its encoder ends, and
   * no later answer was asked to be written there meanwhile. One nobody may keep
   * (`no-store`) takes the entry's copy away instead. */
  const retain = Effect.fnUntraced(function* (
    href: string,
    slot: string,
    screenId: ScreenId,
    schema: Codec,
    answer: Retained,
    merge: (own: OwnState, snapshot: Option.Option<Snapshot>) => Option.Option<OwnState>,
  ) {
    const place = `${href}\u0000${slot}`
    const ask = {}
    const session = identity()
    const entryId = yield* backend.currentEntryId
    /** Whether the screen, its entry and its session are still the ones it was shown in,
     * and no later answer was asked to be written there. */
    const unmoved = Effect.map(
      Effect.all({ url: backend.currentUrl, entry: backend.currentEntryId }),
      ({ url, entry }) =>
        now().screen.screenId === screenId &&
        address(url) === href &&
        identity() === session &&
        entry === entryId &&
        latest.get(place) === ask,
    )
    yield* Effect.acquireUseRelease(
      Effect.sync(() => latest.set(place, ask)),
      () =>
        Effect.gen(function* () {
          const snapshot = yield* Option.match(
            Option.liftPredicate(answer, (answer) => answer.storable),
            {
              onNone: () => Effect.succeed(Option.none<Snapshot>()),
              onSome: (kept) =>
                Effect.map(
                  encoded(schema, kept.data),
                  Option.map((value): Snapshot => ({ value, usableUntil: usableUntil(kept) })),
                ),
            },
          )
          const written = Option.isSome(snapshot) || !answer.storable
          yield* Effect.when(
            writeOwn(href, (own) => merge(own, snapshot)),
            Effect.map(unmoved, (still) => written && still),
          )
        }),
      () =>
        Effect.sync(() => {
          if (latest.get(place) === ask) latest.delete(place)
        }),
    )
  })

  /** The page's data, kept if its route persists and the screen still shows it. */
  const persistData = Effect.fn("Router.persistData", { captureStackTrace: false })(function* (
    found: Found,
    url: URL,
    screenId: ScreenId,
    key: DataKey,
    answer: Retained,
  ) {
    const href = address(url)
    const shows = Option.exists(pageOf(now().screen), (page) => page.key === key && page.screenId === screenId)
    const schema = persistedCodecOf(found)
    if (shows && Option.isSome(schema)) {
      yield* retain(href, "data", screenId, schema.value, answer, (own, snapshot) =>
        Option.match(snapshot, {
          onSome: (snapshot) => Option.some({ ...own, data: { href, key, ...snapshot } }),
          onNone: () =>
            Option.map(
              Option.liftPredicate(own, (own) => own.data !== undefined),
              (own) => Struct.omit(own, ["data"]),
            ),
        }),
      )
    }
  })

  /** A resource's value, kept with its query's own schema if the route persists. */
  const persistResource = Effect.fn("Router.persistResource")(function* (
    route: MountedRoute,
    href: string,
    screenId: ScreenId,
    read: ResourceRead,
    name: string,
    answer: Retained,
  ) {
    const key = read.key
    if (route.persists) {
      yield* retain(href, `resource:${name}`, screenId, read.codec, answer, (own, snapshot) =>
        Option.match(snapshot, {
          onSome: (snapshot) => Option.some({ ...own, resources: { ...own.resources, [name]: { ...snapshot, key } } }),
          onNone: () =>
            Option.map(
              Option.filter(Option.fromUndefinedOr(own.resources), (resources) => Object.hasOwn(resources, name)),
              (resources) => ({ ...own, resources: Rec.remove(resources, name) }),
            ),
        }),
      )
    }
  })

  /** Whether a kept value may still be drawn: what goes by HTTP only for as long as
   * its response said (with nothing said, not at all), the rest until its time ends. */
  const usable = (kept: Snapshot, byHttp: boolean) =>
    !(kept.usableUntil === undefined && byHttp) &&
    !Option.exists(Option.fromNullishOr(kept.usableUntil), (until) => clock.currentTimeMillisUnsafe() >= until)

  /** The time a kept value has left to be drawn, stale from the start. */
  const leftOf = (kept: Snapshot): Lifetime => ({
    freshFor: 0,
    usableFor: Option.getOrNull(
      Option.map(Option.fromNullishOr(kept.usableUntil), (until) =>
        Math.max(0, until - clock.currentTimeMillisUnsafe()),
      ),
    ),
  })

  /** What the entry kept for this address, for this session, if it decodes: drawn as
   * stale, and loaded again behind it. Its resources come with it. */
  const fromEntry = Effect.fn("Router.fromEntry", { captureStackTrace: false })(function* (
    found: Found,
    url: URL,
    entryState: unknown,
  ) {
    const own = ownState(entryState)
    const key = dataKeyOf(found, url)
    const byHttp =
      Option.match(queryAt(found), {
        onNone: () => found.route.freshness,
        onSome: (asked) => asked.source.definition.freshness,
      }) === "http"
    const kept = Option.all({ schema: persistedCodecOf(found), kept: Option.fromUndefinedOr(own.data) }).pipe(
      // Taken for another session: never drawn for this one.
      Option.filter(() => mine(own)),
      Option.filter(({ kept }) => kept.href === address(url) && kept.key === key),
      Option.filter(({ kept }) => usable(kept, byHttp)),
    )
    return yield* Option.match(kept, {
      onNone: () => Effect.succeedNone,
      onSome: ({ schema, kept }) =>
        Effect.flatMap(
          decoded(schema, kept.value),
          Option.match({
            onNone: () => Effect.succeedNone,
            onSome: (data) =>
              Effect.map(resourcesOf(found, url, data, own), (resources) =>
                Option.some<Restored>({
                  key,
                  answer: {
                    data,
                    source: "stale-cache",
                    keep: true,
                    storable: true,
                    lifetime: leftOf(kept),
                    at: clock.currentTimeMillisUnsafe(),
                    builtFrom: [],
                  },
                  resources,
                }),
              ),
          }),
        ),
    })
  })

  /** The resources the entry kept of that data, each by the key its query has now, if
   * the entry kept it under that one. */
  const resourcesOf = (found: Found, url: URL, data: unknown, own: OwnState) => {
    const kept = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
      .filter(() => found.route.persists)
      .flatMap(([name, resource]) =>
        Option.toArray(
          Option.all({
            raw: Option.fromUndefinedOr(own.resources?.[name]),
            asked: Option.liftPredicate(resource, isRouteQuery),
          }),
        ).map(({ raw, asked }) => ({ name, raw, asked })),
      )
      .filter(({ raw, asked }) => usable(raw, asked.source.definition.freshness === "http"))
    return Effect.map(
      Effect.forEach(kept, ({ name, raw, asked }) =>
        Effect.gen(function* () {
          const value = yield* decoded(asked.source.definition.success, raw.value)
          const read = yield* resourceRead(found, url, name, asked)
          return Option.map(
            Option.filter(value, () => Option.isNone(read.keyError) && (raw.key === undefined || raw.key === read.key)),
            (value) => [read.key, value] as const,
          )
        }),
      ),
      (pairs) => new Map(Arr.getSomes(pairs)),
    )
  }

  return EntryHistory.of({ persistData, persistResource, fromEntry })
})

/** What a route that persists keeps of its screen in its history entry. */
export class EntryHistory
  extends /*#__PURE__*/ Context.Service<EntryHistory, EntryRetention>()("adeptus/router/EntryHistory") {}

export const piece = /*#__PURE__*/ Wiring.piece(EntryHistory, make())

/** An answer drawn, and written to the history entry after it: but a copy nobody may
 * keep (`no-store`) is taken away from the entry before its answer is drawn. */
export const drawnThenRetained = (
  answer: Pick<CacheRead, "storable">,
  draw: Effect.Effect<void>,
  retain: Effect.Effect<void>,
) =>
  Bool.match(answer.storable, {
    onTrue: () => Effect.andThen(draw, retain),
    onFalse: () => Effect.andThen(retain, draw),
  })
