// @vitest-environment happy-dom
// A loader that dies while the browser navigates is a bug: the screen says the page
// failed, and the browser's log says which route and why, with the whole cause.
import { Effect, Layer } from "effect"
import { afterEach, expect, it, vi } from "vitest"
import { Inspector, Route } from "../../src"
import * as Navigation from "../../src/navigation"
import { start, WebRouter } from "../../src/web"
import { DevDefects } from "../../src/web/advanced"
import { listenForClientDefects } from "../../src/vite/ClientDefects"
import { routerOf } from "../support/router"

afterEach(() => vi.restoreAllMocks())

const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
const broken = Route.define({
  id: "broken",
  load: () => Effect.die(new TypeError("Cannot read properties of undefined (reading 'price')")),
})
const text = (document: Document, value: string) => document.createTextNode(value)
const app = WebRouter.define({
  router: routerOf([
    { path: "/", route: home },
    { path: "/broken", route: broken },
  ]),
  pages: {
    home: { views: { ready: (props) => text(props.document, props.data) } },
    broken: { views: { ready: (props) => text(props.document, props.data) } },
  },
})

it("logs a loader's defect with its route and cause, once", async () => {
  const logged: Array<string> = []
  for (const method of ["log", "error", "warn", "info"] as const) {
    vi.spyOn(console, method).mockImplementation(
      (...args: Array<unknown>) => void logged.push(args.map(String).join(" ")),
    )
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

it("keeps Chaos Lab failures on the error screen without opening Vite's overlay", async () => {
  const chaos = await Effect.runPromise(Inspector.makeChaos)
  await Effect.runPromise(chaos.setRule({ id: "down", target: "loader", match: "broken", fail: "thread down" }))
  const running = await start(app, {
    root: document.createElement("main"),
    navigation: Navigation.layerMemory("https://app.test/"),
    devtools: Layer.succeed(Inspector.RouterChaos, chaos),
  })
  const send = vi.fn()
  const stop = DevDefects.forward(running, { send })
  try {
    await running.navigate("/broken").catch(() => undefined)
    await expect.poll(() => running.snapshot().screen._tag).toBe("Failed")
    await running.navigate("/")
    expect(running.snapshot().screen.href).toBe("/")
    expect(send).not.toHaveBeenCalled()
  } finally {
    stop()
    await running.dispose()
  }
})

it("forwards each defect once to the dev server, which prints it and shows Vite's overlay", async () => {
  const sent: Array<{ readonly event: string; readonly data: DevDefects.ClientDefect }> = []
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  const root = document.createElement("main")
  const running = await start(app, { root, navigation: Navigation.layerMemory("https://app.test/") })
  const stop = DevDefects.forward(running, { send: (event, data) => void sent.push({ event, data }) })
  try {
    await running.navigate("/broken").catch(() => undefined)
    await expect.poll(() => sent.length).toBe(1)
    await running.navigate("/").catch(() => undefined)
    expect(sent).toEqual([
      {
        event: DevDefects.event,
        data: { routeId: "broken", href: "/broken", cause: expect.stringContaining("reading 'price'") },
      },
    ])
  } finally {
    stop()
    await running.dispose()
  }

  // The dev server's side of the same channel.
  type Listener = (data: unknown, client: { readonly send: (payload: unknown) => void }) => void
  const listeners = new Map<string, Listener>()
  const errors: Array<string> = []
  const client = { send: vi.fn() }
  listenForClientDefects({
    ws: { on: (event: string, listener: Listener) => void listeners.set(event, listener) },
    config: { logger: { error: (message: string) => void errors.push(message) } },
  })
  listeners.get(DevDefects.event)?.(sent[0]?.data, client)
  listeners.get(DevDefects.event)?.({ unexpected: true }, client)
  expect(errors).toEqual([expect.stringContaining("Adeptus could not load route broken at /broken in the browser")])
  expect(errors[0]).toContain("reading 'price'")
  expect(client.send).toHaveBeenCalledTimes(1)
  expect(client.send).toHaveBeenCalledWith({
    type: "error",
    err: expect.objectContaining({ plugin: "adeptus", stack: expect.stringContaining("reading 'price'") }),
  })
})
