import { Array as Arr, Clock, Deferred, Effect, Match as Matching, MutableRef, Option, Schema, Scope, Stream } from "effect"
import { LoadDefect, LoadFailed } from "../errors"
import * as Query from "../Query"
import { matchChain } from "../Route"
import type { MountedRoute } from "../Route"
import { isRouteQuery } from "../RouteQuery"
import type { AnyRouteQuery } from "../RouteQuery"
import type { InitialDatum, ReceivedLate, ShippedEntry } from "../ServerPayload"
import { SessionIdentity } from "../Session"
import { Store } from "../Store"
import { detached } from "../services"
import { dataKeyOf } from "./Addresses"
import { decoded } from "./Entry"
import { branchOf, queryAt } from "./Loads"
import type * as Shipped from "./Shipped"
import type { Hydrate, Received } from "./Shipped"
import type { Found } from "./State"

// What a server's render shipped for the first screen: each entry its layouts and
// page read, decoded with its own query, goes in the store as the network's answer.
// One of another key, query or shape is left out, and loaded as it would be.
export const make = Effect.fnUntraced(function*(deps: {
  readonly routes: ReadonlyArray<MountedRoute>
  readonly initialUrl: URL
  /** The session the store holds data of now. */
  readonly identity: MutableRef.MutableRef<string>
  readonly shipped: Effect.Success<ReturnType<typeof Shipped.make>>
}, hydrate: Hydrate | undefined) {
  const store = yield* Store
  const session = yield* SessionIdentity
  const scope = yield* Scope.Scope
  const { routes, initialUrl, identity } = deps
  const { adopt, reserved, releaseReserved, shippedForFirst, failedForFirst, onceForFirst } = deps.shipped

  /** A resource of a level whose data was shipped: adopted too, if it came fresh with it. */
  const adoptResource = Effect.fnUntraced(function*(entries: ReadonlyArray<ShippedEntry>, receivedAt: Option.Option<number>, asked: AnyRouteQuery) {
    const key = yield* Effect.option(Query.entryKey(asked.source.definition, asked.args))
    const shipped = Option.flatMap(key, (key) => Option.map(Arr.findFirst(entries, (entry) => entry.key === key), (entry) => ({ key, entry })))
    for (const { key, entry } of Option.toArray(shipped)) {
      yield* Matching.valueTags(entry.result, {
        // The key's version before the answer is decoded: a write made meanwhile stays.
        Success: ({ value }) =>
          Effect.gen(function*() {
            const version = yield* store.version(key)
            for (const one of Option.toArray(yield* decoded(Schema.toCodecJson(asked.source.definition.success), value))) {
              yield* adopt(key, asked, { entry, receivedAt }, one, version)
            }
          }),
        Failure: () => Effect.void,
        Defect: () => Effect.void,
      })
    }
  })

  /** Its resources that are queries, shipped fresh with a level's data: adopted too. */
  const adoptResourcesOf = (entries: ReadonlyArray<ShippedEntry>, receivedAt: Option.Option<number>, at: Found, value: unknown) =>
    Effect.forEach(
      Object.values(at.route.resourcesOf({ data: value, params: at.params, search: at.search })).filter(isRouteQuery),
      (resource) => adoptResource(entries, receivedAt, resource),
      { discard: true },
    )

  /**
   * A level's `no-store` answer, as the server drew the first screen with it: kept for
   * the first decision alone, never in the store. A copy this client held of the key
   * (memory, its storage, a history entry's snapshot) is older: revoked, as a `no-store`
   * read here would revoke it, so it is neither drawn nor seeded nor read the next time.
   * Only while the key is at the version it had before the answer was decoded, and the
   * session is the render's: a write made meanwhile (the app's, or another session's
   * store) is newer, and the level reads that instead.
   */
  const onceLevel = (shipped: Hydrate, at: Found, key: string, asked: AnyRouteQuery, datum: InitialDatum) =>
    Effect.gen(function*() {
      const version = yield* store.version(key)
      const value = yield* decoded(Schema.toCodecJson(asked.source.definition.success), datum.value)
      // The session now, as the app says it (the router may not have heard a change yet).
      const mine = Effect.map(session.current, (now) => now === shipped.identity && MutableRef.get(identity) === shipped.identity)
      for (const one of Option.toArray(value)) {
        const revoked = (yield* mine) && (yield* store.revoke(key, version))
        yield* Effect.when(
          Effect.andThen(
            Effect.sync(() => {
              onceForFirst.set(key, { value: one })
            }),
            adoptResourcesOf(shipped.entries, Option.fromUndefinedOr(shipped.receivedAt), at, one),
          ),
          Effect.map(mine, (still) => revoked && still),
        )
      }
    })

  /** One level of the first screen: what the server shipped for the query it reads. */
  const adoptLevel = (shipped: Hydrate, at: Found) => {
    const { entries } = shipped
    const receivedAt = Option.fromUndefinedOr(shipped.receivedAt)
    const key = dataKeyOf(at, initialUrl)
    const cached = Option.flatMap(queryAt(at, initialUrl), (asked) =>
      Option.map(
        Arr.findFirst(entries, (entry) => entry.key === key && entry.query === asked.source.definition.name),
        (entry) => ({ asked, entry }),
      ))
    // Read by a layout and its page alike: taken once.
    const once = Option.flatMap(Option.filter(queryAt(at, initialUrl), () => !onceForFirst.has(key)), (asked) =>
      Option.map(
        Arr.findFirst(shipped.initialData ?? [], (datum) => datum.key === key && datum.query === asked.source.definition.name),
        (datum) => ({ asked, datum }),
      ))
    return Option.match(cached, {
      onNone: () =>
        Option.match(once, {
          onNone: () => Effect.void,
          onSome: ({ asked, datum }) => onceLevel(shipped, at, key, asked, datum),
        }),
      onSome: ({ asked, entry }) =>
        Matching.valueTags(entry.result, {
          Defect: () =>
            Effect.sync(() => {
              failedForFirst.set(key, LoadDefect.fromServer(at.route.id))
            }),
          Failure: ({ error }) =>
            Effect.map(decoded(Schema.toCodecJson(asked.source.definition.error), error), (error) => {
              for (const failure of Option.toArray(error)) failedForFirst.set(key, new LoadFailed({ routeId: at.route.id, error: failure }))
            }),
          // The key's version before the answer is decoded: a write made meanwhile is
          // newer, and stays. Only an answer put in the store is the first screen's,
          // with the resources shipped beside it.
          Success: ({ value }) =>
            Effect.gen(function*() {
              const version = yield* store.version(key)
              for (const one of Option.toArray(yield* decoded(Schema.toCodecJson(asked.source.definition.success), value))) {
                if (yield* adopt(key, asked, { entry, receivedAt }, one, version)) {
                  shippedForFirst.add(key)
                  yield* adoptResourcesOf(entries, receivedAt, at, one)
                }
              }
            }),
        }),
    })
  }

  const adoptFirst = (shipped: Hydrate) =>
    Effect.flatMap(matchChain(routes, initialUrl), (chain) =>
      Effect.forEach(
        Option.getOrElse(Option.flatMap(chain, branchOf), (): ReadonlyArray<Found> => []),
        (at) => adoptLevel(shipped, at),
        { discard: true },
      ))

  /** What the server is still loading for the first screen: reserved, and each taken
   * as it arrives in the same response, from its render and its session only. */
  const reserveLate = Effect.fnUntraced(function*(shipped: Hydrate) {
    for (const { key } of shipped.pending ?? []) {
      reserved.set(key, { arrived: yield* Deferred.make<Option.Option<Received>>(), version: yield* store.version(key) })
    }
    const take = (late: ReceivedLate) =>
      Effect.suspend(() =>
        Option.match(
          Option.filter(Option.fromUndefinedOr(reserved.get(late.entry.key)), () =>
            late.render === shipped.render && late.identity === MutableRef.get(identity)),
          {
            onNone: () => Effect.void,
            onSome: (reservation) =>
              Effect.flatMap(Clock.currentTimeMillis, (now) =>
                Deferred.succeed(reservation.arrived, Option.some({
                  entry: late.entry,
                  receivedAt: Option.some(late.receivedAt ?? now),
                }))),
          },
        )
      )
    // Once the response has ended (or was cut, or this session is no longer the one it
    // was for), what never came is released, and loaded as any other.
    yield* Effect.forkIn(
      detached(Stream.runForEach(shipped.late ?? Stream.empty, take).pipe(Effect.ignoreCause, Effect.ensuring(releaseReserved))),
      scope,
    )
  })

  // Shipped for another session (the page was rendered for Alice, Bob is here now): left out.
  for (const shipped of Option.toArray(Option.filter(Option.fromUndefinedOr(hydrate), (shipped) => shipped.identity === MutableRef.get(identity)))) {
    yield* Effect.when(adoptFirst(shipped), Effect.succeed(shipped.entries.length + (shipped.initialData ?? []).length > 0))
    yield* Effect.when(reserveLate(shipped), Effect.succeed((shipped.pending ?? []).length > 0))
  }
})
