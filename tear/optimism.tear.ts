// Optimistic actions on a page whose layout reads the same query: actions that
// succeed or are refused in any order, loads of the total held and let go, and
// moves to a sibling page and back. While anything is under way the page and its
// layout show the same total; at rest they show the server's.
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import type { AnyRoute } from "../packages/adeptus/src"
import { drain, RouterApp, type View } from "./support/app"
import { optimismTree, type Server } from "./support/optimism"

type Act =
  | { op: "act"; intent: "add" | "times" }
  | { op: "settle"; id: number; ok: boolean }
  | { op: "nav"; href: string }
  | { op: "back" }

interface App {
  router: RouterApp
  server: Server
  page: AnyRoute
}
type Snap = View & { server: number }

const snap = (app: App): Snap => ({ ...app.router.view(), server: app.server.total })

const optimismHost = host<App, Act, Snap, Snap>({
  async open(ctx) {
    const server: Server = { total: 1 }
    const pages: { page?: unknown } = {}
    const router = await RouterApp.open(ctx.bug, optimismTree(server, pages), "/total")
    // The first screen's load waits too: let it go.
    for (const g of [...router.gates]) await router.settle(g.id, true)
    await drain()
    return { router, server, page: pages.page as AnyRoute }
  },
  async act(app, a) {
    switch (a.op) {
      case "act":
        app.router.act(app.page, a.intent, "/total", { n: String(app.router.acted.length) })
        break
      case "settle":
        await app.router.settle(a.id, a.ok)
        break
      case "nav":
        app.router.navigate(a.href)
        break
      case "back":
        app.router.back()
        break
    }
    await drain()
    return snap(app)
  },
  settle: () => drain(),
  observe: snap,
  close: (app) => app.router.close(),
})

export default test<Act, Record<string, never>, { app: typeof optimismHost }>({
  id: "optimism",
  maxSteps: 12,
  concurrency: 2,
  hosts: { app: optimismHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const v = w.snapshots.app
    const out: Choice<Act>[] = [
      choice<Act>({ op: "act", intent: "add" }, 2),
      choice<Act>({ op: "act", intent: "times" }),
      choice<Act>({ op: "nav", href: "/total/more" }),
      choice<Act>({ op: "nav", href: "/total" }),
      choice<Act>({ op: "back" }),
    ]
    for (const g of v?.gates ?? []) {
      out.push(choice<Act>({ op: "settle", id: g.id, ok: true }, 3))
      if (!g.label.startsWith("load")) out.push(choice<Act>({ op: "settle", id: g.id, ok: false }))
    }
    return out
  },
  act(w, a) {
    w.hosts.app.send(a)
  },
  check(w) {
    const v = w.snapshots.app
    if (!v || v.screen.tag !== "Ready") return
    const page = v.screen.data
    const layout = v.screen.layoutData[0]
    expect(layout, "page-and-layout-agree").toEqual(page)
    if (v.gates.length > 0) return
    for (const a of v.acted) assert(a.result !== null, "every-action-settles", `action #${a.n} ${a.intent} never ended`)
    expect(page, "screen-shows-server-at-rest").toEqual(v.server)
  },
})
