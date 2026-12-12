// A layout's own services (`provides`) while navigations into, within, out of and
// between its scopes race, are redirected into it, or fail: at rest, exactly the
// scope on screen is alive, and the page on screen was drawn with a live one.
import { assert, choice, expect, host, knownBug, test, type Choice } from "@anomaly/tear/mbt"
import { drain, RouterApp, type View } from "./support/app"
import { drawers, scopesTree, type Drawers } from "./support/scopes"

type Act =
  | { op: "nav"; href: string }
  | { op: "settle"; id: number; ok: boolean }
  | { op: "back" }
  | { op: "forward" }

interface App { router: RouterApp; drawers: Drawers }
type Snap = View & { live: Array<number> }

const snap = (app: App): Snap => ({
  ...app.router.view(),
  live: app.drawers.built.map((d) => d.id).filter((id) => !app.drawers.released.includes(id)),
})

const scopesHost = host<App, Act, Snap, Snap>({
  async open(ctx) {
    const counted = drawers()
    return { router: await RouterApp.open(ctx.bug, scopesTree(counted)), drawers: counted }
  },
  async act(app, a) {
    switch (a.op) {
      case "nav": app.router.navigate(a.href); break
      case "settle": await app.router.settle(a.id, a.ok); break
      case "back": app.router.back(); break
      case "forward": app.router.forward(); break
    }
    await drain()
    return snap(app)
  },
  settle: () => drain(),
  observe: snap,
  close: (app) => app.router.close(),
})

const HREFS = ["/", "/moved", "/shop/x/a", "/shop/x/b", "/shop/y/a"]

export default test<Act, { sent: number }, { app: typeof scopesHost }>({
  id: "layout-scopes",
  maxSteps: 12,
  concurrency: 2,
  hosts: { app: scopesHost },
  state: () => ({ sent: 0 }),
  choices(w): Choice<Act>[] {
    const gates = w.snapshots.app?.gates ?? []
    const out: Choice<Act>[] = HREFS.map((href) => choice<Act>({ op: "nav", href }, 2))
    out.push(choice<Act>({ op: "back" }), choice<Act>({ op: "forward" }))
    for (const g of [gates[0], gates[gates.length - 1]]) {
      if (!g) continue
      out.push(choice<Act>({ op: "settle", id: g.id, ok: true }, 4))
      out.push(choice<Act>({ op: "settle", id: g.id, ok: false }))
    }
    return out
  },
  act(w, a) {
    if (a.op === "nav") w.state.sent++
    w.hosts.app.send(a)
  },
  check(w) {
    const v = w.snapshots.app
    if (!v) return
    if (v.gates.length === 0) assert(v.live.length <= 1, "one-scope-at-rest", `live drawers ${JSON.stringify(v.live)}`)
    if (v.gates.length > 0) return
    expect(v.pending, "no-pending-at-rest").toEqual(null)
    expect(v.outcomes.length, "every-navigate-settles").toEqual(w.state.sent)
    expect(v.screen.href, "screen-matches-url").toEqual(v.url)
    const inShop = v.screen.layouts.includes("shop")
    expect(v.live.length, "only-the-scope-on-screen-lives").toEqual(inShop ? 1 : 0)
    if (v.screen.tag === "Ready" && typeof v.screen.data === "number" && v.source === "network") {
      // Found by this model: a second navigation joins the first one's load, which
      // ran with a layout instance the screen does not keep (see README).
      if (!v.live.includes(v.screen.data) && !process.env.TEAR_UNMASK) knownBug("load-with-stale-layout-scope")
      assert(v.live.includes(v.screen.data), "page-drawn-with-live-scope", `page read drawer ${v.screen.data}, live ${JSON.stringify(v.live)}`)
    }
  },
})
