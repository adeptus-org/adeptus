// @vitest-environment happy-dom
// A loader that dies while the browser navigates is a bug: the screen says the page
// failed, and the browser's log says which route and why, with the whole cause.
import { Effect } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { Route } from "../src"
import { Navigation } from "../src/advanced"
import { start, WebRouter } from "../src/web"
import { routerOf } from "./support/router"

afterEach(() => vi.restoreAllMocks())

const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
const broken = Route.define({ id: "broken", load: () => Effect.die(new TypeError("Cannot read properties of undefined (reading 'price')")) })
const text = (document: Document, value: string) => document.createTextNode(value)
const app = WebRouter.define({
  router: routerOf([{ path: "/", route: home }, { path: "/broken", route: broken }]),
  pages: {
    home: { views: { ready: (props) => text(props.document, props.data) } },
    broken: { views: { ready: (props) => text(props.document, props.data) } },
  },
})

it("logs a loader's defect with its route and cause, once", async () => {
  const logged: Array<string> = []
  for (const method of ["log", "error", "warn", "info"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: Array<unknown>) => void logged.push(args.map(String).join(" ")))
  }
  const root = document.createElement("main")
  const running = await start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })
  try {
    await running.navigate("/broken").catch(() => undefined)
    await expect.poll(() => running.snapshot().screen._tag).toBe("Failed")
    await expect.poll(() => logged.join("\n")).toContain("Adeptus could not load route broken")
    const report = logged.join("\n")
    expect(report).toContain("reading 'price'")
    expect(logged.filter((line) => line.includes("could not load route broken"))).toHaveLength(1)
  } finally {
    await running.dispose()
  }
})
