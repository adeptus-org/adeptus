import { Clock, Effect, MutableRef, Option, Predicate } from "effect"
import { Navigation } from "../../navigation/Navigation"
import type { ScreenId } from "../Ids"
import type { MountedRoute, Resource } from "../Route"
import { isRouteQuery } from "../RouteQuery"
import { Store } from "../Store"
import type { Codec, SnapshotStamp } from "../Store"
import { address, dataKeyOf } from "./Addresses"
import { claimSnapshot, decoded, encoded, ownState, STATE_KEY } from "./Entry"
import type { OwnState, Snapshot } from "./Entry"
import type { Generation } from "./Generations"
import { persistedCodecOf, queryAt, queryTags } from "./Loads"
import { pageOf } from "./Parts"
import type { ResourceRead } from "./ResourceReads"
import type { Found, State } from "./State"

/** What the router keeps of a screen in its history entry, for the session that wrote
 * it, and what it puts back in the store from there. */
export const make = Effect.fnUntraced(function*(deps: {
  /** The session the store holds data of now. */
  readonly identity: MutableRef.MutableRef<string>
  readonly now: () => State
  readonly generation: () => Generation
  readonly resourceRead: (owner: Found, url: URL, name: string, resource: Resource) => Effect.Effect<ResourceRead>
}) {
  const backend = yield* Navigation
  const store = yield* Store
  // The clock of the app, taken once as the store takes its own: a snapshot's time is
  // read against the clock that stamped it, whatever fiber asks.
  const clock = yield* Clock.Clock
  const { identity, now, generation, resourceRead } = deps
  /** Whether an entry's part of the router's was written for the session there is now. */
  const mine = (own: OwnState) => (own.identity ?? "") === MutableRef.get(identity)

  /** Merges into the router's part of the current entry's state, if that entry
   * is still the one at `href`. */
  const writeOwn = (href: string, patch: (own: OwnState) => Option.Option<OwnState>) =>
    Effect.sync(() => {
      const entry = backend.currentState()
      const own = ownState(entry)
      const next = Option.flatMap(
        Option.liftPredicate(href, (href) => address(backend.currentUrl()) === href),
        // Another session's part of the entry is not this one's to build on.
        () => patch(Option.getOrElse(Option.liftPredicate(own, mine), (): OwnState => ({}))),
      )
      const base = Option.getOrElse(Option.liftPredicate(entry, Predicate.isObjectOrArray), () => ({}))
      for (const written of Option.toArray(next)) {
        backend.setState({ ...base, [STATE_KEY]: { ...written, identity: MutableRef.get(identity) } })
      }
    })

  const persistSnapshot = Effect.fnUntraced(function*(
    href: string, screenId: ScreenId, key: string, schema: Codec, data: unknown,
    keep: boolean, merge: (own: OwnState, snapshot: Option.Option<Snapshot>) => Option.Option<OwnState>,
  ) {
    const here = () => now().screen.screenId === screenId && address(backend.currentUrl()) === href
    /** The value as it is held now, encoded, goes to the entry: if nothing moved
     * while its encoder ran (the session, the screen, the entry, the value itself). */
    const stamped = (stamp: SnapshotStamp) =>
      Effect.gen(function*() {
        const owner = generation()
        const entryId = backend.currentEntryId?.()
        for (const value of Option.toArray(yield* encoded(schema, data))) {
          const current = yield* store.isCurrent(key, stamp.version)
          const unmoved = () =>
            current && generation() === owner && now().screen.screenId === screenId && backend.currentEntryId?.() === entryId &&
            Option.exists(store.snapshot(key, data), (again) => again.version === stamp.version)
          yield* Effect.when(writeOwn(href, (own) => merge(own, Option.some({ ...stamp, value }))), Effect.sync(unmoved))
        }
      })
    yield* Effect.when(
      Effect.suspend(() =>
        Option.match(Option.flatMap(Option.liftPredicate(key, () => keep), (key) => store.snapshot(key, data)), {
          // A validation may revoke a previously cacheable response. A fresh document
          // with memory-only versions must not restore its old copy from this entry.
          onNone: () => Effect.when(writeOwn(href, (own) => merge(own, Option.none())), Effect.sync(() => Option.isNone(store.peek(key)))),
          onSome: stamped,
        })
      ),
      Effect.sync(here),
    )
  })

  const persistData = Effect.fn("Router.persistData")(function*(found: Found, url: URL, screenId: ScreenId, key: string, data: unknown, keep: boolean) {
    const href = address(url)
    const shows = Option.exists(pageOf(now().screen), (page) => page.key === key)
    for (const schema of Option.toArray(Option.filter(persistedCodecOf(found, url), () => shows))) {
      yield* persistSnapshot(href, screenId, key, schema, data, keep, (own, snapshot) =>
        Option.match(snapshot, {
          onSome: (snapshot) => Option.some({ ...own, data: { href, key, ...snapshot } }),
          onNone: () => Option.map(Option.liftPredicate(own, (own) => own.data !== undefined), ({ data: _, ...rest }) => rest),
        }))
    }
  })

  /** Kept with its query's own schema, if the route keeps what it shows; a `no-store`
   * answer (`keep` false) takes the copy the entry kept of it away instead. */
  const persistResource = Effect.fn("Router.persistResource")(function*(
    route: MountedRoute, href: string, screenId: ScreenId, read: ResourceRead, name: string, value: unknown, keep: boolean,
  ) {
    const key = read.key
    for (const schema of Option.toArray(Option.liftPredicate(read.codec, () => route.persists))) {
      yield* persistSnapshot(href, screenId, key, schema, value, keep, (own, snapshot) =>
        Option.match(snapshot, {
          onSome: (snapshot) => Option.some({ ...own, resources: { ...own.resources, [name]: { ...snapshot, key } } }),
          onNone: () =>
            Option.map(
              Option.filter(Option.fromUndefinedOr(own.resources), (resources) => Object.hasOwn(resources, name)),
              ({ [name]: _, ...resources }) => ({ ...own, resources }),
            ),
        }))
    }
  })

  /** The data an entry kept for this address, if it decodes and nothing has been
   * written to its key since the snapshot was taken. */
  const keptData = Effect.fn("Router.keptData")(function*(found: Found, url: URL, entryState: unknown) {
    const own = ownState(entryState)
    const key = dataKeyOf(found, url)
    const asked = queryAt(found, url)
    const byHttp = Option.match(asked, { onNone: () => found.route.freshness, onSome: (asked) => asked.source.definition.freshness }) === "http"
    const kept = Option.all({ schema: persistedCodecOf(found, url), kept: Option.fromUndefinedOr(own.data) }).pipe(
      // Taken for another session: never drawn for this one.
      Option.filter(() => mine(own)),
      Option.filter(({ kept }) => kept.href === address(url) && kept.key === key),
      // What goes by HTTP is kept for as long as its response said: with nothing said, not at all.
      Option.filter(({ kept }) => !(kept.usableUntil === undefined && byHttp)),
      Option.filter(({ kept }) => !Option.exists(Option.fromNullishOr(kept.usableUntil), (until) => clock.currentTimeMillisUnsafe() >= until)),
    )
    return yield* Option.match(kept, {
      onNone: () => Effect.succeedNone,
      onSome: ({ schema, kept }) =>
        Effect.gen(function*() {
          const current = yield* store.isCurrent(key, kept.version)
          const data = Option.flatten(yield* Effect.when(decoded(schema, kept.value), Effect.succeed(current)))
          return Option.map(data, (data) => ({
            key,
            stamp: kept,
            schema,
            tags: Option.match(asked, { onNone: () => found.route.tagsOf(found.params, data, found.search), onSome: queryTags }),
            data,
          }))
        }),
    })
  })

  /** Puts what the entry holds into the cache as already stale, so it is drawn at
   * once and loaded again behind it. Only where memory has nothing, and only what
   * is not older than what has been written since. */
  const seedFromEntry = Effect.fn("Router.seedFromEntry")(function*(found: Found, url: URL, entryState: unknown) {
    return yield* Option.match(yield* keptData(found, url, entryState), {
      onNone: () => Effect.succeed(false),
      onSome: (kept) =>
        Effect.gen(function*() {
          if (!(yield* claimSnapshot(store, kept.key, kept.schema))) return false
          const seeded = yield* store.seed(kept.key, kept.data, kept.stamp.version, kept.stamp, kept.tags)
          yield* Effect.when(seedResources(found, url, kept.data, ownState(entryState)), Effect.succeed(seeded))
          return seeded
        }),
    })
  })
  /** The same for the resources the entry kept of that data: each under the key
   * its query has now, if the entry kept it under that one. */
  const seedResources = (found: Found, url: URL, data: unknown, own: OwnState) => {
    const kept = Object.entries(found.route.resourcesOf({ data, params: found.params, search: found.search }))
      .filter(() => found.route.persists)
      .flatMap(([name, resource]) =>
        Option.toArray(Option.all({
          raw: Option.fromUndefinedOr(own.resources?.[name]),
          asked: Option.liftPredicate(resource, isRouteQuery),
        })).map(({ raw, asked }) => ({ name, raw, asked })))
      .filter(({ raw, asked }) => !(raw.usableUntil === undefined && asked.source.definition.freshness === "http"))
    return Effect.forEach(kept, ({ name, raw, asked }) =>
      Effect.gen(function*() {
        for (const value of Option.toArray(yield* decoded(asked.source.definition.success, raw.value))) {
          const read = yield* resourceRead(found, url, name, asked)
          yield* Effect.when(
            store.seed(read.key, value, raw.version, raw, queryTags(asked)),
            Effect.succeed(!read.keyError && (raw.key === undefined || raw.key === read.key)),
          )
        }
      }), { discard: true })
  }

  return { persistData, persistResource, keptData, seedFromEntry }
})

export type Persistence = Effect.Success<ReturnType<typeof make>>
