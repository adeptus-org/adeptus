// The memory cache lets go of what nothing uses: memory alone keeps nothing for a
// later document, so the value and its version leave the storage under memory too.
import { Effect, Layer, Schema } from "effect"
import type { Duration } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query } from "../../src"
import * as Cache from "../../src/cache"
import * as Memory from "../../src/cache/Memory"
import * as KeyValue from "../../src/cache/storage/KeyValue"
import { CacheStorage } from "../../src/core/cache/CacheStorage"
import type { Retention } from "../../src/cache/session/Inputs"
import * as Loads from "../../src/core/loads/Loads"
import * as Store from "../../src/core/store/Store"
import type { Cache as CachePort } from "../../src/core/cache/CachePort"

const entry = (count: { fetches: number }) =>
  Query.define("cache-memory-retention/entry", {
    success: Schema.String,
    staleTime: "1 day",
    fetch: () => Effect.sync(() => `v${++count.fetches}`),
  })

/** What the storage under memory holds after a read, and once the entry has been idle
 * for two periods of the collector. */
const storedAfter = (retention: Retention) =>
  Effect.gen(function* () {
    const kvs = yield* KeyValueStore.KeyValueStore
    const loads = yield* Loads.make
    const cache = yield* Memory.make(() => loads.current(), retention).pipe(
      Effect.provideServiceEffect(
        CacheStorage,
        Effect.map(KeyValueStore.KeyValueStore, (kvs) => KeyValue.make(kvs)),
      ),
    )
    const Entry = entry({ fetches: 0 })
    yield* Entry.get({}).pipe(Effect.provide(Store.context(Store.over(cache, loads))))
    const read = yield* kvs.size
    yield* TestClock.adjust(retention.idleMillis * 2)
    return { read, idle: yield* kvs.size }
  }).pipe(Effect.provide(KeyValueStore.layerMemory))

it.effect("over a storage that is only memory, an idle entry leaves the storage too", () =>
  Effect.gen(function* () {
    const { read, idle } = yield* storedAfter({ idleMillis: 60_000, forgetsStored: true })
    expect(read).toBeGreaterThan(0)
    expect(idle).toBe(0)
  }),
)

it.effect("over a storage of the platform, an idle entry stays in the storage for the next document", () =>
  Effect.gen(function* () {
    const { read, idle } = yield* storedAfter({ idleMillis: 60_000, forgetsStored: false })
    expect(idle).toBe(read)
  }),
)

const fetchesAfter = (cache: Layer.Layer<CachePort, never, Loads.Loads>, idle: Duration.Input) => {
  const count = { fetches: 0 }
  const Entry = entry(count)
  return Effect.gen(function* () {
    yield* Entry.get({})
    yield* TestClock.adjust(idle)
    yield* TestClock.adjust(idle)
    yield* Entry.get({})
    return count.fetches
  }).pipe(Effect.provide(Store.layer.pipe(Layer.provideMerge(Store.ports(cache)))))
}

it.effect("Cache.memoryWith takes how long an idle entry stays", () =>
  Effect.gen(function* () {
    expect(yield* fetchesAfter(Cache.memoryWith({ idleTime: "10 seconds" }), "10 seconds")).toBe(2)
    expect(yield* fetchesAfter(Cache.memoryWith({ idleTime: "1 hour" }), "10 seconds")).toBe(1)
    expect(yield* fetchesAfter(Cache.memory, "5 minutes")).toBe(2)
  }),
)
