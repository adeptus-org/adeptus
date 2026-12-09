import { Array as Arr, Boolean as Bool, Clock, Effect, MutableRef, Option, PubSub } from "effect"
import type { Scope } from "effect"
import { bindCacheKey, cacheOwner, contractMismatch } from "./CacheKey"
import type { CacheSession, CacheShape, Landed } from "./Cache"
import type { Freshness } from "./Freshness"
import { readInputs } from "./store/Service"
import type { Codec, ExpiryBatch, Lifetime, ReadOptions } from "./store/Service"
import { Lookup } from "./CacheLookup"

/** How many times a load made old in flight begins again before it settles for its answer. */
const MAX_RELOADS = 3

/** How long what it knows of a key nobody retains is kept after it was last used. */
const IDLE_MILLIS = 5 * 60 * 1_000

/** The time an answer has left as it lands: what its response said, or its reader's
 * own time where it said nothing; usable for as long as nothing replaces it, unsaid. */
const lifetimeOf = (said: Option.Option<Freshness>, staleMillis: number): Lifetime => {
  const freshFor = Option.getOrElse(Option.flatMapNullishOr(said, (said) => said.freshFor), () => staleMillis)
  return {
    freshFor,
    usableFor: Option.getOrNull(Option.filter(Option.map(said, (said) => freshFor + said.staleFor), Number.isFinite)),
  }
}

/** What it knows of a key while somebody uses it: the contract its readers share, and
 * what its last answer answers to (its tags) and was built from. */
interface Known {
  readonly owner: Option.Option<object>
  readonly tags: ReadonlyArray<string>
  readonly builtFrom: ReadonlyArray<string>
  readonly usedAt: number
}

/**
 * The cache that keeps nothing. Every read loads (the loads in flight still share one
 * load per key), and every answer lands as one nobody keeps (`keep: false`): a server
 * ships it once, a screen holds it while it shows it, and a history entry keeps it if
 * its response lets it (`storable`). It holds no value, so it has no version (`""`),
 * adopts nothing, and `set` and `update` change nothing.
 *
 * What it remembers is only what keeps reads correct and expiries reaching the screen,
 * and only while somebody uses it:
 * - the contract of a key's readers: two readers of one key with different schemas
 *   are refused, as a cache that keeps would refuse them;
 * - what each answer answers to (its tags) and was built from, so an expiry of a tag
 *   or of a key read to build it reaches a key a screen shows;
 * - when each load in flight began, and what was made old since, so a load made old
 *   while it ran loads again.
 * What nobody retains is forgotten when its last consumer goes, and otherwise once it
 * has not been used for a while.
 */
export const make: Effect.Effect<CacheShape, never, Scope.Scope> = Effect.gen(function*() {
  const clock = yield* Clock.Clock
  const now = () => clock.currentTimeMillisUnsafe()
  const changed = yield* PubSub.unbounded<string>()
  const batches = yield* PubSub.unbounded<ExpiryBatch>()
  const identity = MutableRef.make("")
  const consumers = new Set<(key: string) => boolean>()
  const retained = (key: string) => [...consumers].some((holds) => holds(key))
  const known = new Map<string, Known>()
  const readers = new Map<string, number>()
  // When each load in flight began, and when each name was made old, by one clock.
  const ticks = MutableRef.make(0)
  const begun = new Map<string, number>()
  const expiredAt = new Map<string, number>()

  const knownOf = (key: string): Known =>
    Option.getOrElse(Option.fromUndefinedOr(known.get(key)), (): Known => ({ owner: Option.none(), tags: [], builtFrom: [], usedAt: now() }))
  const used = (key: string, change: (was: Known) => Known) => known.set(key, { ...change(knownOf(key)), usedAt: now() })

  /** Forgets what nobody retains or reads: all of it, or what was last used long ago. */
  const forget = (idleOnly: boolean) => {
    const at = now()
    for (const [key, was] of known) {
      if (!retained(key) && !readers.has(key) && !begun.has(key) && (!idleOnly || at - was.usedAt >= IDLE_MILLIS)) known.delete(key)
    }
  }
  /** Nothing is loading: no load can be made old any more. */
  const settled = () => {
    if (begun.size === 0) expiredAt.clear()
  }

  /** A reader's contract for the key: the first one claims it, another one is refused. */
  const claim = (key: string, owner: object) => Effect.suspend(() => {
    const was = knownOf(key)
    return Option.match(was.owner, {
      onNone: () => Effect.sync(() => used(key, (was) => ({ ...was, owner: Option.some(owner) }))),
      onSome: (claimed) =>
        Bool.match(claimed === owner, {
          onTrue: () => Effect.sync(() => used(key, (was) => was)),
          onFalse: () => Effect.die(contractMismatch(key)),
        }),
    })
  })
  const checkReader = (key: string, options: ReadOptions) =>
    Option.match(Option.orElse(Option.fromUndefinedOr(options[cacheOwner]), () => Option.fromUndefinedOr(options.schema?.ast)), {
      onNone: () => Effect.void,
      onSome: (owner) => claim(key, owner),
    })

  /** Whether one of the names was made old after the load that began at `from`. */
  const madeOldSince = (names: ReadonlyArray<string>, from: number) =>
    names.some((name) => (expiredAt.get(name) ?? 0) > from)

  const session: CacheSession = {
    lookup: (key, options) => Effect.as(checkReader(key, options), Lookup.Network()),
    begin: (key) => Effect.sync(() => {
      const tick = MutableRef.incrementAndGet(ticks)
      begun.set(key, tick)
      return tick
    }),
    joinable: (key) => !madeOldSince([key], begun.get(key) ?? Number.POSITIVE_INFINITY),
    commit: (key: string, options: ReadOptions, landing) => Effect.sync(() => {
      const tags = options.tags?.(landing.data) ?? []
      // Made old while it ran (its key, or a tag of its answer): it begins again, a few times.
      if (madeOldSince([key, ...tags], landing.from) && landing.retries < MAX_RELOADS) return Option.none<Landed>()
      begun.delete(key)
      settled()
      const reads = [...landing.reads.keys()]
      used(key, (was) => ({ ...was, tags, builtFrom: reads }))
      return Option.some<Landed>({
        data: landing.data,
        keep: false,
        storable: Option.getOrElse(Option.map(landing.said, (said) => said.keep), () => true),
        version: "",
        lifetime: lifetimeOf(landing.said, options.staleMillis),
        at: now(),
        builtFrom: reads,
        [readInputs]: reads,
      })
    }),
    reading: (key, by) => Effect.sync(() => {
      const count = (readers.get(key) ?? 0) + by
      if (count > 0) {
        readers.set(key, count)
        return
      }
      readers.delete(key)
      // Its last reader left: a load that failed or was let go ends here, and one that
      // goes on is checked again as it commits.
      begun.delete(key)
      settled()
    }),
  }

  const expire = (names: ReadonlyArray<string>) => Effect.sync(() => {
    forget(true)
    const wanted = new Set(names)
    const direct = [...known].filter(([key, was]) => wanted.has(key) || was.tags.some((tag) => wanted.has(tag))).map(([key]) => key)
    // What was built from what was made old is old too, as far as it was built.
    const hits = new Set(direct)
    const grow = (): void => {
      const more = [...known]
        .filter(([key, was]) => !hits.has(key) && was.builtFrom.some((dep) => hits.has(dep) || wanted.has(dep)))
        .map(([key]) => key)
      for (const key of more) hits.add(key)
      if (more.length > 0) grow()
    }
    grow()
    const keys = Arr.dedupe([...names, ...hits])
    // Marked only while something loads: what began after it reads the change.
    if (begun.size > 0) for (const name of keys) expiredAt.set(name, MutableRef.incrementAndGet(ticks))
    return { hits: [...hits], keys }
  }).pipe(
    Effect.tap(({ keys }) => PubSub.publish(batches, { keys, cause: "explicit" })),
    Effect.map(({ hits }) => hits),
  )

  yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.sleep(IDLE_MILLIS), Effect.sync(() => forget(true)))))

  return {
    current: () => session,
    [bindCacheKey]: (name: string, owner: object, _schema?: Codec) => claim(name, owner),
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
        // Its consumer gone: what nobody else retains is forgotten now.
        () => Effect.sync(() => {
          consumers.delete(holds)
          forget(false)
        }),
      )),
    rotate: (next) => Effect.sync(() => {
      const moved = MutableRef.getAndSet(identity, next) !== next
      if (moved) {
        known.clear()
        begun.clear()
        expiredAt.clear()
      }
      return moved
    }),
  }
})
