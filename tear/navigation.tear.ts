// Navigations racing each other, their loads ended in an order the test picks:
// after any sequence of pushes, Back/Forward and loads that succeed or fail, the
// router at rest agrees with its history and leaves no navigation hanging.
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import { drain, RouterApp, type View } from "./support/app"

type Act =
  | { op: "nav"; href: string }
  | { op: "settle"; id: number; ok: boolean }
  | { op: "back" }
  | { op: "forward" }
  | { op: "reload" }

interface State {
  sent: number
  /** The last push sent, and whether Back/Forward moved the history after it. */
  last: { n: number; href: string; traversedAfter: boolean } | null
}

const routerHost = host<RouterApp, Act, View, View>({
  open: (ctx) => RouterApp.open(ctx.bug),
  async act(app, a) {
    switch (a.op) {
      case "nav":
        app.navigate(a.href)
        break
      case "settle":
        await app.settle(a.id, a.ok)
        break
      case "back":
        app.back()
        break
      case "forward":
        app.forward()
        break
      case "reload":
        app.reload()
        break
    }
    await drain()
    return app.view()
  },
  settle: () => drain(),
  observe: (app) => app.view(),
  close: (app) => app.close(),
})

export default test<Act, State, { app: typeof routerHost }>({
  id: "navigation-race",
  maxSteps: 12,
  concurrency: 2,
  bug: "ignores-traverse",
  hosts: { app: routerHost },
  state: () => ({ sent: 0, last: null }),
  choices(w): Choice<Act>[] {
    const gates = w.snapshots.app?.gates ?? []
    const out: Choice<Act>[] = [
      choice<Act>({ op: "nav", href: "/p/1" }, 2),
      choice<Act>({ op: "nav", href: "/p/2" }, 2),
      choice<Act>({ op: "nav", href: "/" }),
      choice<Act>({ op: "back" }),
      choice<Act>({ op: "forward" }),
      choice<Act>({ op: "reload" }),
    ]
    for (const g of [gates[0], gates[gates.length - 1]]) {
      if (!g) continue
      out.push(choice<Act>({ op: "settle", id: g.id, ok: true }, 3))
      out.push(choice<Act>({ op: "settle", id: g.id, ok: false }))
    }
    return out
  },
  act(w, a) {
    if (a.op === "nav") w.state.last = { n: w.state.sent++, href: a.href, traversedAfter: false }
    if ((a.op === "back" || a.op === "forward" || a.op === "reload") && w.state.last) w.state.last.traversedAfter = true
    w.hosts.app.send(a)
  },
  check(w) {
    const v = w.snapshots.app
    if (!v || v.gates.length > 0) return
    // At rest: no load is waiting, so nothing may still be under way.
    expect(v.pending, "no-pending-at-rest").toEqual(null)
    assert(v.origin === null || v.origin.phase === "failed", "no-origin-at-rest", JSON.stringify(v.origin))
    expect(v.outcomes.length, "every-navigate-settles").toEqual(w.state.sent)
    expect(v.screen.href, "screen-matches-url").toEqual(v.url)
    const last = w.state.last
    if (last && !last.traversedAfter) {
      const outcome = v.outcomes.find((o) => o.n === last.n)
      if (outcome?.result === "Committed") expect(v.url, "last-push-wins").toEqual(last.href)
    }
  },
})
