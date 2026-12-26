// One piece of a session's cache on its own: `Writes`, over the real entries in memory
// and a storage that only records what it is asked. Every piece reads what it needs
// from its requirements, so a test gives it another storage without opening a session.
import { Clock, Effect, Layer, Option, PubSub, Ref, Schema, Stream } from "effect"
import { expect, it } from "@effect/vitest"
import type { ExpiryBatch } from "../../src/core/cache/CacheContract"
import { SessionStorage } from "../../src/cache/session/Durable"
import type { Storage } from "../../src/cache/session/Durable"
import * as Entries from "../../src/cache/session/Entries"
import { SessionInputs } from "../../src/cache/session/Inputs"
import { makeState, entryOf } from "../../src/cache/session/State"
import * as Publication from "../../src/cache/session/Publication"
import * as Starts from "../../src/cache/session/Starts"
import * as Writes from "../../src/cache/session/Writes"

type Asked = readonly [string, ...ReadonlyArray<unknown>]

/** A storage that holds versions in a map and records every write it is asked for. */
const recording = (asked: Array<Asked>): Storage => {
  const versions = new Map<string, string>()
  const version = (name: string) => Effect.sync(() => versions.get(name) ?? "")
  return {
    transact: (prepare) => prepare,
    afterCommit: (change) => change,
    atomic: false,
    storedReadsCurrent: () => Effect.succeed(true),
    version,
    observeInput: version,
    checked: () => Effect.succeed(true),
    capture: () => Effect.succeed({ version: "", token: "", epochs: {} }),
    nextVersion: (name) =>
      Effect.map(version(name), (previous) => ({ previous, token: `${(Number.parseInt(previous, 10) || 0) + 1}.t` })),
    setVersion: (name, token) =>
      Effect.sync(() => {
        versions.set(name, token)
        asked.push(["setVersion", name, token])
      }),
    epochsOf: () => Effect.succeed({}),
    isCurrent: () => Effect.succeed(true),
    fromStore: () => Effect.succeedNone,
    unstore: (name) =>
      Effect.sync(() => {
        asked.push(["unstore", name])
      }),
    advanceEpochs: () => Effect.succeed({}),
    ownEpoch: () => Effect.succeed(false),
    observe: () => Effect.succeed({ version: "", token: "", epochs: {} }),
    save: (name, value) =>
      Effect.sync(() => {
        asked.push(["save", name, value.value])
      }),
    changedElsewhere: Effect.succeed(Stream.empty),
  }
}

/** `Writes` over real entries, its storage the recording one, its changes told on `changed`. */
const writing = (asked: Array<Asked>, changed: PubSub.PubSub<string>) =>
  Writes.layer.pipe(
    Layer.provide(Publication.layer),
    Layer.provide(Starts.layer),
    Layer.provideMerge(Entries.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(SessionStorage, recording(asked)),
        Layer.effect(
          SessionInputs,
          Effect.gen(function* () {
            return {
              state: yield* makeState(),
              clock: yield* Clock.Clock,
              consumers: new Set<(key: string) => boolean>(),
              changed,
              batches: yield* PubSub.unbounded<ExpiryBatch>(),
              loads: () => ({
                loading: () => false,
                inFlight: () => Effect.succeedNone,
                pending: () => new WeakSet(),
                size: () => 0,
              }),
              retention: { idleMillis: 5 * 60 * 1_000, forgetsStored: false },
            }
          }),
        ),
      ),
    ),
  )

const written = <A, E>(
  body: (
    asked: Array<Asked>,
    told: Array<string>,
  ) => Effect.Effect<A, E, Writes.SessionWrites | Entries.SessionEntries>,
) => {
  const asked: Array<Asked> = []
  const told: Array<string> = []
  return Effect.gen(function* () {
    const changed = yield* PubSub.unbounded<string>()
    const listening = yield* PubSub.subscribe(changed)
    const result = yield* body(asked, told).pipe(Effect.provide(writing(asked, changed)))
    told.push(...(yield* PubSub.takeAll(listening)))
    return { result, asked, told }
  })
}

it.effect("writes a key to memory only, when nothing asked to store its value", () =>
  Effect.gen(function* () {
    const { result, asked, told } = yield* written(() =>
      Effect.gen(function* () {
        const { write } = yield* Writes.SessionWrites
        const { state } = yield* Entries.SessionEntries
        const held = yield* write("a", 1, 10_000, 20_000)
        return { held, entry: entryOf(yield* Ref.get(state), "a") }
      }),
    )
    expect(Option.map(result.held, (held) => held.data)).toEqual(Option.some(1))
    expect(Option.map(result.entry.held, (held) => held.data)).toEqual(Option.some(1))
    // A new version, and nothing saved: the entry has no schema to store it with.
    expect(asked).toEqual([["setVersion", "a", "1.t"]])
    expect(told).toEqual(["a"])
  }),
)

it.effect("saves the encoded value when the entry stores it", () =>
  Effect.gen(function* () {
    const { asked } = yield* written(() =>
      Effect.gen(function* () {
        const { write } = yield* Writes.SessionWrites
        return yield* write("n", 42, 10_000, 20_000, (entry) => ({
          ...entry,
          storesValue: true,
          schema: Option.some(Schema.Number),
        }))
      }),
    )
    expect(asked).toEqual([
      ["setVersion", "n", "1.t"],
      ["save", "n", 42],
    ])
  }),
)

it.effect("marks a no-store answer: a new version, nothing held, nothing stored", () =>
  Effect.gen(function* () {
    const { result, asked, told } = yield* written(() =>
      Effect.gen(function* () {
        const { write, revoked } = yield* Writes.SessionWrites
        const { state } = yield* Entries.SessionEntries
        yield* write("k", "old", 10_000, 20_000)
        const revision = Option.getOrThrow(yield* revoked("k"))
        return { revision, entry: entryOf(yield* Ref.get(state), "k") }
      }),
    )
    expect(result.revision).toEqual({ previous: "1.t", token: "2.t" })
    expect(result.entry.onceVersion).toBe(result.revision.token)
    expect(Option.isNone(result.entry.held)).toBe(true)
    expect(asked).toEqual([
      ["setVersion", "k", "1.t"],
      ["setVersion", "k", "2.t"],
      ["unstore", "k"],
    ])
    expect(told).toEqual(["k", "k"])
  }),
)
