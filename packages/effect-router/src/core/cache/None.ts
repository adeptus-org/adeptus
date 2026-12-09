import { Array as Arr, Effect, MutableRef, Option, PubSub } from "effect"
import type { Scope } from "effect"
import { bindCacheKey } from "../CacheKey"
import type { CacheSession, CacheShape, Landed } from "../Cache"
import type { Freshness } from "../Freshness"
import { readInputs } from "../store/Service"
import type { ExpiryBatch, Lifetime, ReadOptions } from "../store/Service"
import { Lookup } from "./Lookup"

/** How many times a load made old in flight begins again before it settles for its answer. */
const MAX_RELOADS = 3

/** The time an answer has left as it lands: what its response said, or its reader's
 * own time where it said nothing; usable for as long as nothing replaces it, unsaid. */
const lifetimeOf = (said: Option.Option<Freshness>, staleMillis: number): Lifetime => {
  const freshFor = Option.getOrElse(Option.flatMapNullishOr(said, (said) => said.freshFor), () => staleMillis)
  return {
    freshFor,
    usableFor: Option.getOrNull(Option.filter(Option.map(said, (said) => freshFor + said.staleFor), Number.isFinite)),
  }
}

/**
 * The cache that keeps nothing. Every read loads (the loads in flight still share one
 * load per key), and every answer lands as one nobody keeps (`keep: false`), as a
 * `no-store` answer does in a cache that keeps: a server ships it once, a screen holds
 * it while it shows it, and a history entry keeps it if its response lets it
 * (`storable`). It holds no value, so it has no version (`""`), adopts nothing, and
 * `set` and `update` change nothing.
 *
 * What it remembers is only what makes an expiry reach the screen: the tags of the
 * keys a screen retains (`retainWhile`), while it retains them, so an action that names
 * a tag reloads what is visible under it; and the keys whose load is in flight, so one
 * made old meanwhile loads again.
 */
export const make: Effect.Effect<CacheShape, never, Scope.Scope> = Effect.gen(function*() {
  const changed = yield* PubSub.unbounded<string>()
  const batches = yield* PubSub.unbounded<ExpiryBatch>()
  const identity = MutableRef.make("")
  const consumers = new Set<(key: string) => boolean>()
  const retained = (key: string) => [...consumers].some((holds) => holds(key))
  // The tags of the keys a screen retains, while it retains them.
  const tags = new Map<string, ReadonlyArray<string>>()
  // The keys whose load is in flight, and those of them made old since it began.
  const loading = new Set<string>()
  const madeOld = new Set<string>()

  const session: CacheSession = {
    lookup: () => Effect.succeed(Lookup.Network()),
    begin: (key) => Effect.sync(() => {
      loading.add(key)
      madeOld.delete(key)
      return 0
    }),
    joinable: (key) => !madeOld.has(key),
    commit: (key: string, options: ReadOptions, landing) => Effect.sync(() => {
      // Made old while it ran: it begins again, a few times.
      if (madeOld.has(key) && landing.retries < MAX_RELOADS) return Option.none<Landed>()
      loading.delete(key)
      madeOld.delete(key)
      if (retained(key)) tags.set(key, options.tags?.(landing.data) ?? [])
      const reads = [...landing.reads.keys()]
      return Option.some<Landed>({
        data: landing.data,
        keep: false,
        storable: Option.getOrElse(Option.map(landing.said, (said) => said.keep), () => true),
        version: "",
        lifetime: lifetimeOf(landing.said, options.staleMillis),
        builtFrom: reads,
        [readInputs]: reads,
      })
    }),
    reading: () => Effect.void,
  }

  const expire = (names: ReadonlyArray<string>) => Effect.gen(function*() {
    const wanted = new Set(names)
    for (const key of [...tags.keys()].filter((key) => !retained(key))) tags.delete(key)
    const hits = [...tags].filter(([key, under]) => wanted.has(key) || under.some((tag) => wanted.has(tag))).map(([key]) => key)
    const keys = Arr.dedupe([...names, ...hits])
    for (const key of keys.filter((key) => loading.has(key))) madeOld.add(key)
    yield* PubSub.publish(batches, { keys, cause: "explicit" })
    return hits
  })

  return {
    current: () => session,
    [bindCacheKey]: () => Effect.void,
    peek: () => Option.none(),
    knows: () => false,
    holds: () => Effect.succeed(false),
    snapshot: () => Option.none(),
    version: () => Effect.succeed(""),
    adopt: () => Effect.succeed(false),
    // Nothing is held: a key is always at the version a no-store answer asks for.
    revoke: (_, ifVersion) => Effect.succeed(ifVersion === ""),
    set: () => Effect.void,
    update: () => Effect.void,
    invalidate: (key) => Effect.asVoid(expire([key])),
    expire,
    changes: PubSub.subscribe(changed),
    expirations: PubSub.subscribe(batches),
    retainWhile: (holds) =>
      Effect.asVoid(Effect.acquireRelease(
        Effect.sync(() => { consumers.add(holds) }),
        () => Effect.sync(() => { consumers.delete(holds) }),
      )),
    rotate: (next) => Effect.sync(() => {
      const moved = MutableRef.getAndSet(identity, next) !== next
      if (moved) {
        tags.clear()
        loading.clear()
        madeOld.clear()
      }
      return moved
    }),
  }
})
