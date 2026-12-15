import { Array as Arr, Clock, Effect, Filter, Match as Matching, Option, Scope, Stream } from "effect"
import { entryKey, tagOf } from "../../query/Key"
import type { Chain } from "../../route/Route"
import { isRouteQuery, readsOnServer } from "../../query/RouteQuery"
import type { AnyRouteQuery } from "../../query/RouteQuery"
import type { InitialDatum, ReceivedLate, ShippedEntry } from "../../ServerPayload"
import { SessionIdentity } from "../../Session"
import { detached } from "../../effect/services"
import { dataKeyOf } from "../reads/Addresses"
import { branchOf, contractAt, type DataContract } from "../reads/Queries"
import type { Hydrate, LateDelivery } from "./Shipped"
import type { Found } from "../screen/State"
import { EngineConfig } from "../Config"
import { Lifetimes } from "../session/Generations"
import { lateDelivery, ShippedAnswers } from "./Shipped"

/** The sender may have kept nothing. A lifetime still gives the receiving
 * cache the same choice as for any other successful read. Hidden inputs
 * cross the wire as query names and invalidate by family until a local read. */
const forClient = (payload: Hydrate): Hydrate => {
  const [reusable, once] = Arr.partition(
    payload.initialData ?? [],
    Filter.fromPredicate((datum: InitialDatum) => datum.storable === true),
  )
  const entries = reusable.map((datum): ShippedEntry => ({
    key: datum.key,
    query: datum.query,
    lifetime: datum.lifetime,
    ...(datum.becameStale && { becameStale: true }),
    builtFrom: [...(datum.observes?.keys ?? []), ...(datum.observes?.queries ?? []).map(tagOf)],
    result: { _tag: "Success", value: datum.value },
  }))
  return { ...payload, entries: [...payload.entries, ...entries], initialData: once }
}

// What a server's render shipped for the first screen: each entry its layouts and
// page read, decoded with its own query, goes in the store as the network's answer.
// One of another key, query or shape is left out, and loaded as it would be.
export const make = /*#__PURE__*/ Effect.fnUntraced(function* (
  hydrate: Option.Option<Hydrate>,
  chain: Option.Option<Chain>,
) {
  const session = yield* SessionIdentity
  const scope = yield* Scope.Scope
  const { initialUrl } = yield* EngineConfig
  const { identity } = yield* Lifetimes
  const { accept, acceptFailure, acceptOnce, first, reserve, arrive, releaseReserved } = yield* ShippedAnswers

  /** A resource of a level whose data was shipped: adopted too, if it came fresh with it. */
  const adoptResource = Effect.fnUntraced(function* (
    entries: ReadonlyArray<ShippedEntry>,
    receivedAt: Option.Option<number>,
    asked: AnyRouteQuery,
  ) {
    const key = yield* Effect.option(entryKey(asked.source.definition, asked.args))
    const shipped = Option.flatMap(key, (key) =>
      Option.map(
        Arr.findFirst(entries, (entry) => entry.key === key && entry.query === asked.source.definition.name),
        (entry) => ({ key, entry }),
      ),
    )
    if (Option.isSome(shipped)) {
      const { key, entry } = shipped.value
      yield* Matching.valueTags(entry.result, {
        Success: ({ value }) => accept(key, asked, { entry, receivedAt }, value),
        Failure: () => Effect.void,
        Defect: () => Effect.void,
      })
    }
  })

  /** Its resources that are queries, shipped fresh with a level's data: adopted too. */
  const adoptResourcesOf = (
    entries: ReadonlyArray<ShippedEntry>,
    receivedAt: Option.Option<number>,
    at: Found,
    value: unknown,
  ) =>
    Effect.forEach(
      Object.values(at.route.resourcesOf({ data: value, params: at.params, search: at.search })).filter(
        (resource) => isRouteQuery(resource) && readsOnServer(resource),
      ),
      (resource) => adoptResource(entries, receivedAt, resource),
      { discard: true },
    )

  const mine = (shipped: Hydrate) =>
    Effect.map(session.current, (current) => current === shipped.identity && identity() === shipped.identity)
  const onceValue = (shipped: Hydrate, key: string, asked: DataContract, datum: InitialDatum) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      acceptOnce(key, asked, datum, shipped.receivedAt ?? now, mine(shipped)),
    )

  /** One level of the first screen: what the server shipped for the query it reads. */
  const adoptLevel = (shipped: Hydrate, at: Found) => {
    const { entries } = shipped
    const receivedAt = Option.fromUndefinedOr(shipped.receivedAt)
    const key = dataKeyOf(at, initialUrl)
    const cached = Option.flatMap(contractAt(at), (asked) =>
      Option.map(
        Arr.findFirst(entries, (entry) => entry.key === key && entry.query === asked.source.definition.name),
        (entry) => ({ asked, entry }),
      ),
    )
    // Read by a layout and its page alike: decided once.
    const once = Option.flatMap(contractAt(at), (asked) =>
      Option.map(
        Arr.findFirst(
          shipped.initialData ?? [],
          (datum) => datum.key === key && datum.query === asked.source.definition.name,
        ),
        (datum) => ({ asked, datum }),
      ),
    )
    return Option.match(cached, {
      onNone: () =>
        Option.match(once, {
          onNone: () => Effect.void,
          // The shared datum is decided once; each level declares its own resources from it.
          onSome: ({ asked, datum }) =>
            Effect.flatMap(
              onceValue(shipped, key, asked, datum),
              Option.match({
                onNone: () => Effect.void,
                onSome: (value) => adoptResourcesOf(entries, receivedAt, at, value),
              }),
            ),
        }),
      onSome: ({ asked, entry }) =>
        Matching.valueTags(entry.result, {
          Defect: () =>
            Effect.sync(() => {
              first.defect(key, asked)
            }),
          // Decoded after a newer local value, it is not the screen's: that value is.
          Failure: ({ error }) => Effect.asVoid(acceptFailure(key, asked, error)),
          // Only an answer put in the store is the first screen's, with the resources
          // shipped beside it: a write made while it was decoded is newer, and stays.
          Success: ({ value }) =>
            Effect.gen(function* () {
              const one = yield* accept(key, asked, { entry, receivedAt }, value)
              if (Option.isSome(one)) {
                yield* adoptResourcesOf(entries, receivedAt, at, one.value)
              }
            }),
        }),
    })
  }

  const adoptFirst = (shipped: Hydrate) =>
    Effect.forEach(
      Option.getOrElse(Option.flatMap(chain, branchOf), (): ReadonlyArray<Found> => []),
      (at) => adoptLevel(shipped, at),
      { discard: true },
    )

  /** What the server is still loading for the first screen: reserved, and each taken
   * as it arrives in the same response, from its render and its session only. */
  const reserveLate = Effect.fnUntraced(function* (shipped: Hydrate, delivery: LateDelivery) {
    for (const { key, query } of delivery.pending) {
      yield* reserve(key, query, mine(shipped))
    }
    const take = (late: ReceivedLate) =>
      Effect.when(
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          arrive(late.entry.key, {
            entry: late.entry,
            receivedAt: Option.some(late.receivedAt ?? now),
            ...(late.serverMillis !== undefined && { serverMillis: late.serverMillis }),
          }),
        ),
        Effect.sync(
          () => late.render === delivery.render && late.identity === shipped.identity && late.identity === identity(),
        ),
      )
    // Once the response has ended (or was cut, or this session is no longer the one it
    // was for), what never came is released, and loaded as any other.
    yield* Effect.forkIn(
      detached(Stream.runForEach(delivery.late, take).pipe(Effect.ignoreCause, Effect.ensuring(releaseReserved))),
      scope,
    )
  })

  // Shipped for another session (the page was rendered for Alice, Bob is here now): left out.
  if (Option.isSome(hydrate) && hydrate.value.identity === identity()) {
    const shipped = hydrate.value
    yield* Effect.when(
      adoptFirst(forClient(shipped)),
      Effect.succeed(shipped.entries.length + (shipped.initialData ?? []).length > 0),
    )
    const delivery = lateDelivery(shipped)
    if (Option.isSome(delivery)) yield* reserveLate(shipped, delivery.value)
  }
})
