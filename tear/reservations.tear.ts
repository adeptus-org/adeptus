// What a streamed first screen reserved (`pending`), read by its bindings while the
// late entries arrive, expire, are written over locally, or the response ends:
// no read waits forever, each reservation settles once, and no read is handed a
// value the client already knew to be old.
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import { drain, KEYS, type Key, ReservationsApp, type ReservationsView } from "./support/reservations"

type Act =
  | { op: "read"; k: Key }
  | { op: "interrupt"; id: number }
  | { op: "arrive"; k: Key; ok: boolean }
  | { op: "expire"; k: Key }
  | { op: "write"; k: Key }
  | { op: "release" }
  | { op: "end" }

const reservationsHost = host<ReservationsApp, Act, ReservationsView, ReservationsView>({
  open: (ctx) => ReservationsApp.open(ctx.bug),
  close: (app) => app.close(),
  async act(app, a) {
    switch (a.op) {
      case "read":
        app.read(a.k)
        break
      case "interrupt":
        app.interrupt(a.id)
        break
      case "arrive":
        await app.arrive(a.k, a.ok)
        break
      case "expire":
        await app.expire(a.k)
        break
      case "write":
        await app.write(a.k)
        break
      case "release":
        await app.release()
        break
      case "end":
        await app.end()
        break
    }
    await drain()
    return app.view()
  },
  settle: () => drain(),
  observe: (app) => app.view(),
})

export default test<Act, { ended: boolean }, { app: typeof reservationsHost }>({
  id: "late-reservations",
  maxSteps: 10,
  concurrency: 2,
  bug: "lost-end",
  hosts: { app: reservationsHost },
  state: () => ({ ended: false }),
  choices(w): Choice<Act>[] {
    const v = w.snapshots.app
    const out: Choice<Act>[] = [choice<Act>({ op: "release" }), choice<Act>({ op: "end" })]
    for (const k of KEYS) {
      out.push(choice<Act>({ op: "read", k }, 3))
      out.push(choice<Act>({ op: "arrive", k, ok: true }, 2))
      out.push(choice<Act>({ op: "arrive", k, ok: false }))
      out.push(choice<Act>({ op: "expire", k }))
      out.push(choice<Act>({ op: "write", k }))
    }
    for (const r of v?.reads ?? []) if (r.result === null) out.push(choice<Act>({ op: "interrupt", id: r.id }))
    return out
  },
  act(w, a) {
    if (a.op === "end") w.state.ended = true
    w.hosts.app.send(a)
  },
  check(w) {
    const v = w.snapshots.app
    if (!v) return
    for (const key of new Set(v.settled.map((s) => s.key))) {
      expect(v.settled.filter((s) => s.key === key).length, "settles-once").toEqual(1)
    }
    for (const r of v.reads) {
      assert(r.result !== "died", "no-reader-defects", `read ${r.id} of ${r.key}`)
      if (r.startedAfter.expired)
        assert(r.result !== "Delivered", "no-delivery-after-expire", `read ${r.id} of ${r.key}`)
      if (r.startedAfter.written)
        assert(r.result !== "Delivered", "no-delivery-over-local-write", `read ${r.id} of ${r.key}`)
    }
    if (v.released || w.state.ended) {
      for (const r of v.reads)
        assert(r.result !== null, "no-read-waits-after-the-response-ends", `read ${r.id} of ${r.key} still waiting`)
    }
    if (v.released) expect(v.settled.length, "every-reservation-settles").toEqual(KEYS.length)
  },
})
