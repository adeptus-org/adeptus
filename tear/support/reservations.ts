// The first screen's reservations of what a server is still streaming (`pending`
// in a ServerPayload). A real memory store fences the late answers against
// local writes. The model's take reports when a reader reached delivery.
import { Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import { Query, Route } from "../../packages/adeptus/src"
import { Store } from "../../packages/adeptus/src/advanced"
import * as Cache from "../../packages/adeptus/src/cache"
import * as Reservations from "../../packages/adeptus/src/core/router/firstscreen/ShippedReservations"
import { drain } from "./app"

class Item extends Query.Service<Item>()("tear/Item", {
  args: { n: Schema.Number },
  success: Schema.String,
}) {}

export const KEYS = ["k1", "k2"] as const
export type Key = (typeof KEYS)[number]
const argsOf: Record<Key, { n: number }> = { k1: { n: 1 }, k2: { n: 2 } }
export const keyOf = (k: Key) => {
  const key = Item.keyOf(argsOf[k])
  if (key === null) throw new Error(`Invalid fixture for ${k}`)
  return key
}
export const QUERY = Item.definition.name

export interface ReadRecord {
  readonly id: number
  readonly key: Key
  /** What had happened to the key before this read started. */
  readonly startedAfter: { expired: boolean; written: boolean; released: boolean }
  result: string | null
}

export class ReservationsApp {
  readonly settled: Array<{ key: string; outcome: string }> = []
  readonly reads: Array<ReadRecord> = []
  readonly fibers = new Map<number, Fiber.Fiber<unknown, unknown>>()
  readonly expired = new Set<Key>()
  readonly written = new Set<Key>()
  released = false
  readonly r: ReturnType<typeof Reservations.make>

  private constructor(
    readonly scope: Scope.Closeable,
    readonly store: Store.StoreShape,
    readonly bug?: string,
  ) {
    this.r = Reservations.make(
      scope,
      store,
      ({ received }) =>
        Effect.succeed({
          _tag: "Delivered" as const,
          value: received.entry.result._tag === "Success" ? received.entry.result.value : null,
          lifetime: received.entry.lifetime,
          at: 0,
        }),
      (info) => Effect.sync(() => void this.settled.push({ key: info.key, outcome: info.outcome })),
    )
  }

  static open(bug?: string) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        return yield* Effect.gen(function* () {
          const ports = yield* Layer.build(Store.ports(Cache.memory))
          const store = yield* Effect.provide(Store.fromPorts, ports)
          const app = new ReservationsApp(scope, store, bug)
          for (const k of KEYS) {
            const key = keyOf(k)
            yield* app.r.reserve(key, QUERY, Effect.succeed(true))
            if (!app.r.isReserved(key, QUERY)) return yield* Effect.die(`Could not reserve ${key}`)
          }
          return app
        }).pipe(
          Scope.provide(scope),
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
        )
      }),
    )
  }

  close() {
    return Effect.runPromise(this.r.endReservations.pipe(Effect.ensuring(Scope.close(this.scope, Exit.void))))
  }

  read(k: Key) {
    const record: ReadRecord = {
      id: this.reads.length,
      key: k,
      startedAfter: { expired: this.expired.has(k), written: this.written.has(k), released: this.released },
      result: null,
    }
    this.reads.push(record)
    const asked = Route.query(Item, argsOf[k])
    const fiber = Effect.runFork(this.r.bindShipped(keyOf(k), asked, "page", () => true))
    this.fibers.set(record.id, fiber)
    fiber.addObserver((exit) => {
      record.result = Exit.isSuccess(exit) ? exit.value._tag : Exit.hasInterrupts(exit) ? "interrupted" : "died"
    })
  }

  interrupt(id: number) {
    const fiber = this.fibers.get(id)
    if (fiber) Effect.runFork(Fiber.interrupt(fiber))
  }

  arrive(k: Key, ok: boolean) {
    return Effect.runPromise(
      this.r.arrive(keyOf(k), {
        entry: {
          key: keyOf(k),
          query: QUERY,
          lifetime: { freshFor: 60_000, usableFor: 60_000 },
          result: ok ? { _tag: "Success", value: `item ${k}` } : { _tag: "Failure", error: "nope" },
        },
        receivedAt: Option.some(0),
      }),
    )
  }

  async expire(k: Key) {
    const hit = await Effect.runPromise(this.r.releaseExpired([keyOf(k)]))
    if (hit.length > 0) this.expired.add(k)
    return hit
  }

  async write(k: Key) {
    const accepted = await Effect.runPromise(
      this.store.adopt(keyOf(k), `local ${k}`, { lifetime: { freshFor: 60_000, usableFor: 60_000 } }),
    )
    if (!accepted) throw new Error(`Local write rejected for ${k}`)
    this.written.add(k)
  }

  async release() {
    this.released = true
    // Planted: the end of the response is lost on its way to the reservations.
    if (this.bug !== "lost-end") await Effect.runPromise(this.r.releaseReserved)
  }

  end() {
    return Effect.runPromise(this.r.endReservations)
  }

  view() {
    return {
      reads: this.reads.map((r) => ({ ...r, startedAfter: { ...r.startedAfter } })),
      settled: [...this.settled],
      released: this.released,
      reserved: KEYS.filter((k) => this.r.isReserved(keyOf(k), QUERY)),
    }
  }
}

export type ReservationsView = ReturnType<ReservationsApp["view"]>
export { drain }
