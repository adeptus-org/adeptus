// Time, randomness, logs, timers and the running of Effects go through Effect, so an
// app's Clock, Random, Logger and runtime own them and a test can drive them. Only the
// runtime's edges (Node, Vite, Workers, the browser's own callbacks) step outside, and
// each is named here with why. `app/effect-purity.test.ts` checks the behaviour; this
// checks the code.
import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { parseSync, Visitor } from "vite-plus"
import { describe, expect, it } from "vitest"
import { filesIn, src } from "../support/boundaries"

/** What steps outside Effect. */
type Impurity = "console" | "Date.now" | "new Date()" | "performance.now" | "Math.random" | "timer" | "Effect.run"

const timers = new Set(["setTimeout", "setInterval", "queueMicrotask"])

/** Each impurity a module's code says (not its strings or comments), once per kind. */
const impuritiesIn = (file: string): ReadonlySet<Impurity> => {
  const found = new Set<Impurity>()
  new Visitor({
    MemberExpression: (node) => {
      if (node.computed) return
      const said =
        node.object.type === "Identifier" && node.property.type === "Identifier"
          ? `${node.object.name}.${node.property.name}`
          : ""
      if (said.startsWith("console.")) found.add("console")
      if (said === "performance.now") found.add("performance.now")
      if (said === "Date.now") found.add("Date.now")
      if (said === "Math.random") found.add("Math.random")
      if (said.startsWith("Effect.run")) found.add("Effect.run")
      if (node.property.type === "Identifier" && timers.has(node.property.name)) found.add("timer")
    },
    NewExpression: (node) => {
      if (node.callee.type === "Identifier" && node.callee.name === "Date" && node.arguments.length === 0)
        found.add("new Date()")
    },
    CallExpression: (node) => {
      if (node.callee.type === "Identifier" && timers.has(node.callee.name)) found.add("timer")
    },
  }).visit(parseSync(file, readFileSync(file, "utf8")).program)
  return found
}

interface Edge {
  readonly may: ReadonlyArray<Impurity>
  readonly why: string
}

/** The runtime's edges, what each may do outside Effect, and why. */
const edgeList: ReadonlyArray<readonly [string, Edge]> = [
  // The inline transport timestamps frames before the Effect runtime exists.
  ["web/DocumentHydration.ts", { may: ["performance.now"], why: "translate the browser transport timestamp" }],
  // The Node server: its shutdown deadline is Node's own timer, and an error with no
  // response left to carry it goes to the process's stderr.
  ["node/index.ts", { may: ["timer", "console"], why: "Node server entry" }],
  // The Worker entry: an error with no response left to carry it goes to the Worker's log.
  ["worker/index.ts", { may: ["console"], why: "Worker entry" }],
  // The Vite plugin and its CLI speak to the developer's terminal.
  ["vite/Cli.ts", { may: ["console"], why: "the adeptus CLI's output" }],
  ["vite/index.ts", { may: ["console"], why: "the Vite plugin's terminal output" }],
  // The browser entry: it runs the app's Layer.
  ["web/Start.ts", { may: ["Effect.run"], why: "the browser's entry point" }],
  // The Navigation API asks its handlers for a Promise: the one place an Effect becomes one.
  ["navigation/browser/Handlers.ts", { may: ["Effect.run"], why: "the Navigation API's handlers" }],
  // A public key or href made by a synchronous caller runs its codec synchronously.
  ["core/effect/synchronous.ts", { may: ["Effect.run"], why: "synchronous public adapters" }],
  // The view services a template reads synchronously while it is described, kept in
  // SubscriptionRefs that the router's DOM callbacks set.
  ["dom/view/ActionRefs.ts", { may: ["Effect.run"], why: "synchronous view services" }],
  ["dom/view/RouterServices.ts", { may: ["Effect.run"], why: "synchronous view services" }],
  ["renderer/view/NavigationServices.ts", { may: ["Effect.run"], why: "synchronous view services" }],
  // A template is described synchronously: a region's own state is patched as it is.
  ["renderer/template/Describe.ts", { may: ["Effect.run"], why: "synchronous template description" }],
  // The components that follow refs are drawn again together after the DOM callbacks
  // that changed them: one microtask, outside any fiber.
  ["renderer/template/LiveElements.ts", { may: ["timer"], why: "batched redraws of DOM callbacks" }],
]
const edges = new Map(edgeList.map(([file, edge]) => [join(src, file), edge]))

const files = filesIn(src)

describe("the package's code", () => {
  it("knows its modules and its edges", () => {
    expect(files.length).toBeGreaterThan(300)
    expect([...edges.keys()].filter((file) => !files.includes(file)).map((file) => relative(src, file))).toEqual([])
  })

  it("steps outside Effect only at the runtime's edges", () => {
    const outside = files.flatMap((file) => {
      const may = edges.get(file)?.may ?? []
      return [...impuritiesIn(file)]
        .filter((said) => !may.includes(said))
        .map((said) => `${relative(src, file)}: ${said}`)
    })
    expect(outside).toEqual([])
  })

  it("names no edge that keeps to Effect", () => {
    const needless = [...edges].flatMap(([file, { may }]) =>
      may.filter((kind) => !impuritiesIn(file).has(kind)).map((kind) => `${relative(src, file)}: ${kind}`),
    )
    expect(needless).toEqual([])
  })
})

it("uses Effect for DevTools identifiers and wall time", () => {
  const devtools = join(src, "../../adeptus-devtools/src")
  const outside = filesIn(devtools).flatMap((file) =>
    [...impuritiesIn(file)]
      .filter((name) => name === "Math.random" || name === "Date.now" || name === "new Date()")
      .map((name) => `${relative(devtools, file)}: ${name}`),
  )
  expect(outside).toEqual([])
})
