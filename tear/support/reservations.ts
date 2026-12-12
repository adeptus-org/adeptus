// The first screen's reservations of what a server is still streaming (`pending`
// in a ServerPayload), alone: the real `ShippedReservations` over a store that only
// counts versions, its `take` handing the arrived value over as delivered.
import { Effect, Exit, Fiber, Option, Schema } from "effect"
import { Query, Route } from "../../packages/effect-router/src"
import * as Reservations from "../../packages/effect-router/src/core/router/firstscreen/ShippedReservations"
import type { RouteId } from "../../packages/effect-router/src/core/Ids"
import { drain } from "./app"

class Item extends Query.Service<Item>()("tear/Item", {
  args: { n: Schema.Number },
  success: Schema.String,
}) {}

export const KEYS = ["k1", "k2"] as const
export type Key = (typeof KEYS)[number]
const argsOf: Record<Key, { n: number }> = { k1: { n: 1 }, k2: { n: 2 } }
export const keyOf = (k: Key) => Item.keyOf(argsOf[k])!
export const QUERY = Item.definition.name

export interface ReadRecord {
  readonly id: number
  readonly key: Key
  /** What had happened to the key before this read started. */
  readonly startedAfter: { expired: boolean; written: boolean; released: boolean }
  result: string | null
}

export class ReservationsApp {
  readonly versions = new Map<string, number>()
  readonly settled: Array<{ key: string; outcome: string }> = []
  readonly reads: Array<ReadRecord> = []
  readonly fibers = new Map<number, Fiber.Fiber<unknown, unknown>>()
  readonly expired = new Set<Key>()
  readonly written = new Set<Key>()
  released = false
  readonly r: ReturnType<typeof Reservations.make>

  constructor(readonly bug?: string) {
    const self = this
    this.r = Reservations.make(
      {
        version: (key) => Effect.sync(() => String(self.versions.get(key) ?? 0)),
        expire: () => Effect.void,
      } as Parameters<typeof Reservations.make>[0],
      (_key, _asked, received) =>
        Effect.succeed({
          _tag: "Delivered" as const,
          value: received.entry.result._tag === "Success" ? received.entry.result.value : null,
          lifetime: received.entry.lifetime,
          at: 0,
        }),
      (info) => Effect.sync(() => void self.settled.push({ key: info.key, outcome: info.outcome })),
    )
  }

  static async open(bug?: string) {
    const app = new ReservationsApp(bug)
    for (const k of KEYS) await Effect.runPromise(app.r.reserve(keyOf(k), QUERY))
    return app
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
    const fiber = Effect.runFork(this.r.awaitShipped(keyOf(k), asked as never, "page" as RouteId))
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
    return Effect.runPromise(this.r.arrive(keyOf(k), {
      entry: {
        key: keyOf(k),
        query: QUERY,
        lifetime: { freshFor: 60_000, usableFor: 60_000 },
        result: ok ? { _tag: "Success", value: `item ${k}` } : { _tag: "Failure", error: "nope" },
      },
      receivedAt: Option.some(0),
    }))
  }

  async expire(k: Key) {
    const hit = await Effect.runPromise(this.r.releaseExpired([keyOf(k)]))
    if (hit.length > 0) this.expired.add(k)
    return hit
  }

  write(k: Key) {
    this.versions.set(keyOf(k), (this.versions.get(keyOf(k)) ?? 0) + 1)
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
