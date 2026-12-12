import { Cause, Context, Effect, Exit, Layer, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
import { FormAction, Query, Route } from "../src"
import { DocumentShell, ServerActions, ServerRouter } from "../src/server"
import { Page, WebRouter } from "../src/web"
import { memoryCache } from "./support/defaults"
import { headless } from "./support/headless"
import { routerOf } from "./support/router"

const origin = "https://actions.test"
const post = (signal?: AbortSignal) => new Request(origin + "/", {
  method: "POST", headers: { origin, accept: "application/vnd.effect-router.action+json" },
  body: new URLSearchParams({ intent: "save" }), signal,
})
const form = FormAction.define({ input: Schema.Struct({}), success: Schema.String, error: Schema.Never })
const page = Route.define({ id: "page", actions: ({ action }) => ({ save: action({ ...form }) }) })
const pages = { page: { views: { ready: Page.template(page, (_, ui) => ui.el("p", {}, "Page")) } } }
const app = WebRouter.define({ router: routerOf([{ path: "/", route: page }]), pages })
const shell = DocumentShell.layer("<html><body><!--router-view--><!--router-tail--></body></html>")
const platform = Layer.merge(headless, shell)

it("refuses ambiguous intents in either server entry point before any action runs", () => {
  const layout = Route.define({ id: "layout", actions: ({ action }) => ({ save: action({ ...form }) }) })
  const router = routerOf([{ path: "/", layout, index: page }])
  const site = WebRouter.define({ router, pages: {
    ...pages, layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", {})) } },
  } })
  const write = vi.fn(() => Effect.succeed("saved"))
  const actions = [ServerActions.bind(page, "save", form, write)]
  const error = expect.objectContaining({ _tag: "InvalidRoutes", intents: [{ intent: "save", routeIds: ["layout", "page"] }] })
  expect(() => ServerActions.handler(router.tree, actions)).toThrow(error)
  expect(() => ServerRouter.handler(site, { actions })).toThrow(error)
  expect(() => ServerRouter.handler(site, {})).toThrow(error)
  expect(write).not.toHaveBeenCalled()
})

it("rejects duplicate route ids and allows the same intent on sibling pages", async () => {
  const duplicate = Route.define({ id: "page" })
  const tree = Route.tree([{ path: "/", route: page }, { path: "/other", route: duplicate }])
  const save = ServerActions.bind(page, "save", form, () => Effect.succeed("saved"))
  expect(() => ServerActions.handler(tree, [save])).toThrow(expect.objectContaining({ _tag: "InvalidRoutes", shared: ["page"] }))
  const sibling = Route.define({ id: "sibling", actions: ({ action }) => ({ save: action({ ...form }) }) })
  const siblings = Route.tree([{ path: "/", route: page }, { path: "/other", route: sibling }])
  const dispatch = ServerActions.handler(siblings, [save, ServerActions.bind(sibling, "save", form, () => Effect.succeed("other"))])
  const response = await Effect.runPromise(dispatch(post()))
  expect(await response.json()).toEqual({ _tag: "Success", value: "saved" })
})

it("shares one configured cache across acquisition, guards and actions, isolated per POST", async () => {
  let reads = 0
  const name = Query.define("actions/request-name", {
    success: Schema.String, staleTime: "1 minute", fetch: () => Effect.sync(() => String(++reads)),
  })
  const read = Effect.orDie(name.get({}))
  const guarded = Route.define({
    id: "guarded", guards: [Route.guard(Effect.as(read, Context.empty()))],
    actions: ({ action }) => ({ save: action({ ...form }) }),
  })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", route: guarded }]),
    pages: { guarded: { views: { ready: Page.template(guarded, (_, ui) => ui.el("main", {})) } } },
  })
  const handle = ServerRouter.handler(site, {
    cache: memoryCache, requestLayer: () => Layer.merge(platform, Layer.effectDiscard(read)),
    headers: () => ({ "x-document-only": "yes" }),
    actions: [ServerActions.bind(guarded, "save", form, () => Effect.andThen(read, read))],
  })
  for (const expected of ["1", "2"]) {
    const response = await Effect.runPromise(handle(post()))
    expect(response.headers.has("x-document-only")).toBe(false)
    expect(await response.json()).toEqual({ _tag: "Success", value: expected })
  }
  expect(reads).toBe(2)
})

it.each(["acquisition", "action"] as const)("interrupts a POST during %s and releases the layer once with the actual exit", async (step) => {
  const controller = new AbortController()
  const started = Promise.withResolvers<void>()
  const waiting = Effect.andThen(Effect.sync(() => started.resolve()), Effect.never)
  const released: Array<Exit.Exit<unknown, unknown>> = []
  const services = Layer.effectDiscard(Effect.gen(function*() {
    yield* Effect.addFinalizer(exit => Effect.sync(() => { released.push(exit) }))
    if (step === "acquisition") yield* waiting
  }))
  const handle = ServerRouter.handler(app, {
    requestLayer: () => Layer.merge(platform, services),
    actions: [ServerActions.bind(page, "save", form, () => waiting)],
  })
  const run = Effect.runPromiseExit(handle(post(controller.signal)))
  await started.promise
  controller.abort()
  const exit = await run
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
  expect(released).toHaveLength(1)
  expect(Exit.isFailure(released[0]) && Cause.hasInterruptsOnly(released[0].cause)).toBe(true)
})

it("drains the POST's pending query before releasing the request layer", async () => {
  const events: Array<string> = []
  const started = Promise.withResolvers<void>()
  const controller = new AbortController()
  const lookup = Query.define("actions/slow", {
    success: Schema.String, fetch: () => Effect.andThen(Effect.sync(() => started.resolve()), Effect.never)
      .pipe(Effect.ensuring(Effect.sync(() => events.push("drained")))),
  })
  const handle = ServerRouter.handler(app, {
    requestLayer: () => Layer.merge(platform, Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("released"))))),
    actions: [ServerActions.bind(page, "save", form, () => Effect.orDie(lookup.get({})))],
  })
  const run = Effect.runPromiseExit(handle(post(controller.signal)))
  await started.promise
  controller.abort()
  const exit = await run
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
  expect(events).toEqual(["drained", "released"])
})

it("asks only for the bound branches' external services and keeps requirements separate across siblings", async () => {
  class Account extends Context.Service<Account, string>()("actions/Account") {}
  class Viewer extends Context.Service<Viewer, string>()("actions/Viewer") {}
  class Unrelated extends Context.Service<Unrelated, string>()("actions/Unrelated") {}
  const layout = Route.define({ id: "layout", provides: [Layer.effect(Viewer, Effect.map(Account, id => "viewer " + id))] })
  const child = Route.define({
    id: "child", guards: [Route.guard(Effect.as(Viewer, Context.empty()))],
    actions: ({ action }) => ({ save: action({ ...form }) }),
  })
  const unrelated = Route.define({ id: "unrelated", guards: [Route.guard(Effect.as(Unrelated, Context.empty()))] })
  const tree = Route.tree([
    { path: "/", layout, index: child },
    { path: "/other", route: page },
    { path: "/unrelated", route: unrelated },
  ])
  const own = ServerActions.bind(child, "save", form, () => Effect.service(Viewer))
  const other = ServerActions.bind(page, "save", form, () => Effect.service(Viewer))
  const one = ServerActions.handler(tree, [own])(post())
  expectTypeOf<Effect.Services<typeof one>>().toEqualTypeOf<Account>()
  const both = ServerActions.handler(tree, [own, other])(post())
  expectTypeOf<Effect.Services<typeof both>>().toEqualTypeOf<Account | Viewer>()
  const response = await Effect.runPromise(Effect.provideService(one, Account, "Ada"))
  expect(await response.json()).toEqual({ _tag: "Success", value: "viewer Ada" })
})

it("counts layout services and a request-provided document shell in the integrated handler", async () => {
  class Viewer extends Context.Service<Viewer, string>()("actions/ProvidedViewer") {}
  class Writer extends Context.Service<Writer, string>()("actions/Writer") {}
  const layout = Route.define({ id: "layout", provides: [Layer.succeed(Viewer, "Ada")] })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", layout, index: page }]),
    pages: { ...pages, layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", {})) } } },
  })
  const response = ServerRouter.handler(site, {
    requestLayer: () => platform,
    actions: [ServerActions.bind(page, "save", form, () => Effect.gen(function*() {
      return (yield* Writer) + (yield* Viewer)
    }))],
  })(post())
  expectTypeOf<Effect.Services<typeof response>>().toEqualTypeOf<Writer>()
  const result = await Effect.runPromise(Effect.provideService(response, Writer, "saved "))
  expect(await result.json()).toEqual({ _tag: "Success", value: "saved Ada" })
})
