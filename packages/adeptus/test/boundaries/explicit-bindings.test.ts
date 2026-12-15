// What the renderer and the router attach to their values is either carried on the
// value itself, as data, or kept by its identity for a stated reason: these say both.
import { Context, Effect, Exit, Option, Result, Schema, SubscriptionRef } from "effect"
import { expect, it } from "vitest"
import { Query, Route } from "../../src"
import { bindingOf, showPending } from "../../src/core/query/PublishedResource"
import { rootsOf } from "../../src/core/route/Mount"
import { selectRoute } from "../../src/core/route/Selection"
import { describe, uiIn } from "../../src/renderer/template"
import { Region } from "../../src/renderer/template/Nodes"
import { lookupFor, make } from "../../src/screen/view/ViewRegistry"
import { ForeignViews, Page } from "../../src/web"

const ui = uiIn(Context.empty())

it("carries an element's identity on its description for the browser, and none in a server's", () => {
  const node = ui.el("ul", {}, ui.el("li", { key: "a" }, "a"), ui.el("li", {}, "b"))
  const client = Result.getOrThrow(describe(node, { render: Option.none(), prefix: "", cache: Option.none() })).node
  const server = Result.getOrThrow(
    describe(node, { server: true, render: Option.none(), prefix: "", cache: Option.none() }),
  ).node
  expect(client.children.map((child) => (child._tag === "Element" ? child.identity?.position : undefined))).toEqual([
    "k:a",
    1,
  ])
  expect(server.identity).toBeUndefined()
  expect(server.children.every((child) => child._tag === "Element" && child.identity === undefined)).toBe(true)
})

it("carries a following component's redraw and a region's maker on the template nodes themselves", () => {
  class Count extends Context.Service<Count, { readonly current: SubscriptionRef.SubscriptionRef<number> }>()(
    "test/bindings/Count",
  ) {}
  const count = { current: Effect.runSync(SubscriptionRef.make(1)) }
  const Counter = Page.component(
    { uses: { count: Count }, follows: ({ count }) => ({ value: count.current }) },
    (_props: {}, _services, { el }, { value }) => el("p", {}, String(value)),
  )
  const Plain = Page.component({ uses: {} }, (_props: {}, _services, { el }) => el("p", {}, "plain"))
  const level = uiIn(Context.make(Count, count))
  const following = Counter(level, {})
  expect(following.live?.follows).toHaveLength(1)
  expect(following.live?.again()).toMatchObject({ _tag: "Element", tag: "p" })
  expect(Plain(level, {}).live).toBeUndefined()

  const region = new Region(
    {},
    { name: "word", state: { _tag: "Loading" } },
    () => ui.text("…"),
    () => Effect.succeed(ui.text("!")),
    false,
  )
  expect(region.ofComponent).toBe(false)
  expect(region.madeByComponent().ofComponent).toBe(true)
  expect(region.madeByComponent().name).toBe("word")
})

it("binds a resource's codecs to the very snapshot published, never to an equal one from the wire", () => {
  const Word = Query.define("test/bindings/published", { success: Schema.String, fetch: () => Effect.succeed("word") })
  const [, state] = showPending(["word", Route.query(Word, {})])
  expect(Option.isSome(bindingOf(state))).toBe(true)
  const fromWire: unknown = JSON.parse(JSON.stringify(state))
  expect(fromWire).toEqual({ _tag: "Loading" })
  expect(Option.isNone(bindingOf({ _tag: "Loading" }))).toBe(true)
})

it("ranks a frozen tree's pages once, and a list that may change anew each time", () => {
  const one = Route.tree([{ path: "/a", route: Route.define({ id: "a" }) }])
  const two = Route.tree([{ path: "/b", route: Route.define({ id: "b" }) }])
  const list = [...rootsOf(one)]
  expect(Option.isNone(selectRoute(list, "/b"))).toBe(true)
  list.push(...rootsOf(two))
  expect(Option.map(selectRoute(list, "/b"), (found) => found.page.route.id)).toEqual(Option.some("b"))
  expect(Object.isFrozen(rootsOf(one))).toBe(true)
})

it("carries the tree a view table was made for, and refuses it for another", () => {
  const home = Route.define({ id: "home", load: () => Effect.succeed("Home") })
  const tree = Route.tree([{ path: "/", route: home }])
  const other = Route.tree([{ path: "/", route: home }])
  const views = make(tree, {
    home: { view: { ready: Page.template(home, (page, { el }) => el("h1", {}, page.data)) } },
  })
  expect(Exit.isSuccess(Effect.runSyncExit(lookupFor(tree, views)))).toBe(true)
  const refused = Effect.runSyncExit(lookupFor(other, views))
  expect(
    Exit.isFailure(refused) && refused.cause.reasons[0]?._tag === "Fail" && refused.cause.reasons[0].error,
  ).toBeInstanceOf(ForeignViews)
})
