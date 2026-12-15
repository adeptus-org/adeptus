import { Effect, Option } from "effect"
import { expect, it, vi } from "vitest"
import { causalChain } from "../../src/core/journal/CausalChain"
import { DataKey } from "../../src/core/Ids"
import { operations } from "../../src/core/journal/Operations"
import {
  carryOperation,
  operationOf,
  resumeStartup,
  stampOperation,
  transferOperation,
} from "../../src/core/journal/OperationEnvelope"

const key = DataKey.make("a")
const otherKey = DataKey.make("b")
const present = <A>(value: A | undefined) => Option.getOrThrow(Option.fromUndefinedOr(value))

it("assigns IDs only to executed reads and keeps the owner from refresh creation", () =>
  Effect.runSync(
    Effect.gen(function* () {
      const writer = yield* operations(true)
      const current = Effect.map(writer.current, present)
      const [parent, during] = yield* writer.start(Effect.all([current, writer.refresh([])]))
      const ordinal = (id: string) => Number(id.split(".").at(-1))
      const delayed = during(key)(current)
      const abandoned = during(DataKey.make("never"))(current)
      expect(Effect.isEffect(abandoned)).toBe(true)
      const first = yield* writer.start(during(otherKey)(current))
      const second = yield* delayed
      expect(first.parentIds).toEqual([parent.operationId])
      expect(second.parentIds).toEqual([parent.operationId])
      // Only the subsequent start and the first executed read consumed IDs.
      expect(ordinal(first.operationId)).toBe(ordinal(parent.operationId) + 2)
      expect(ordinal(second.operationId)).toBe(ordinal(first.operationId) + 1)
      expect(yield* delayed).toBe(second)
      expect(yield* writer.current).toBeUndefined()
    }),
  ))

it("allocates one operation for concurrent readers and a separate one for the next refresh", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const writer = yield* operations(true)
      const current = Effect.map(writer.current, present)
      const begin = writer.refresh([])
      const during = yield* begin
      const readers = yield* Effect.forEach(Array.from({ length: 32 }), () => during(key)(writer.load(key)(current)), {
        concurrency: "unbounded",
      })
      const shared = yield* during(key)(current)
      expect(readers.every((operation) => operation === shared)).toBe(true)
      const nested = yield* during(key)(writer.load(otherKey)(current))
      expect(nested.parentIds).toEqual([shared.operationId])
      const next = yield* begin
      expect((yield* next(key)(current)).operationId).not.toBe(shared.operationId)
    }),
  ))

it("isolates writers and their recorded chains when an app fixes Math.random", () => {
  using _random = vi.spyOn(Math, "random").mockReturnValue(0)
  Effect.runSync(
    Effect.gen(function* () {
      const one = yield* operations(true)
      const two = yield* operations(true)
      const first = present(yield* one.start(one.current))
      const second = present(yield* two.start(two.current))
      const event = { _tag: "CacheHit", seq: 1, at: 0, route: "page", key, stale: false } as const
      const a = { ...event, ...first }
      const b = { ...event, ...second }
      expect(causalChain([a, b], a)).toEqual([a])
      expect(yield* one.start(two.current)).toBeUndefined()
    }),
  )
})

it("cannot resume a copied operation using the recorded ID alone", () =>
  Effect.runSync(
    Effect.gen(function* () {
      const writer = yield* operations(true)
      const original = present(writer.startup)
      expect(yield* writer.resume(original)(writer.current)).toBe(original)
      expect(yield* writer.resume({ ...original })(writer.current)).toBeUndefined()
    }),
  ))

it("joins only matching expirations, in order, without duplicates or foreign parents", () =>
  Effect.runSync(
    Effect.gen(function* () {
      const make = operations(true)
      const writer = yield* make
      const other = yield* make
      const message = yield* writer.start(Effect.sync(() => carryOperation({})))
      const a = present(yield* writer.expiration(message))
      const b = present(yield* writer.expiration({}))
      const foreign = present(yield* other.expiration(message))
      expect(a.parentIds).toHaveLength(1)
      expect(foreign.parentIds).toEqual([])
      const during = yield* writer.refresh([
        { keys: ["a", "both"], operation: a },
        { keys: ["b", "both"], operation: b },
        { keys: ["both", "b"], operation: b },
        { keys: ["a", "both"], operation: foreign },
      ])
      const read = (name: string) => during(DataKey.make(name))(Effect.map(writer.current, present))
      expect((yield* read("a")).parentIds).toEqual([a.operationId])
      expect((yield* read("b")).parentIds).toEqual([b.operationId])
      expect((yield* read("both")).parentIds).toEqual([a.operationId, b.operationId])
      expect(yield* read("a")).toBe(yield* read("a"))
    }),
  ))

it("carries causes across publications without changing the source, payload, spread or JSON", () =>
  Effect.runSync(
    Effect.gen(function* () {
      const writer = yield* operations(true)
      const data = Object.freeze({ value: 1 })
      const source = Object.freeze({ data })
      const publication = Object.freeze(yield* writer.start(Effect.sync(() => carryOperation(source))))
      const cause = present(operationOf(publication))
      expect(operationOf(data)).toBeUndefined()
      expect(operationOf(source)).toBeUndefined()
      expect(publication.data).toBe(data)
      expect(operationOf({ ...publication })).toBeUndefined()
      expect(JSON.stringify(publication)).toBe(JSON.stringify(source))
      expect(operationOf(transferOperation(publication, { data }))).toBe(cause)
      const router = stampOperation({}, writer.startup)
      expect(yield* writer.start(resumeStartup(router)(writer.current))).toBe(writer.startup)
    }),
  ))

it("returns the original effect and envelope when the journal is disabled", () =>
  Effect.runSync(
    Effect.gen(function* () {
      const disabled = yield* operations(false)
      const work = Effect.succeed(1)
      const envelope = {}
      expect(disabled.start(work)).toBe(work)
      expect(disabled.load(key)(work)).toBe(work)
      expect((yield* disabled.refresh([]))(key)(work)).toBe(work)
      expect(yield* disabled.expiration(envelope)).toBeUndefined()
      expect(carryOperation(envelope)).toBe(envelope)
      expect(stampOperation(envelope, disabled.startup)).toBe(envelope)
    }),
  ))
