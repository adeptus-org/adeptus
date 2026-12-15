import { Cause, Context, Effect, Exit, Layer, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
import { FormAction, Query, Route } from "../../src"
import { DocumentShell, ServerActions, ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { memoryCache } from "../support/defaults"
import { headless } from "../support/headless"
import { routerOf } from "../support/router"

const origin = "https://actions.test"
const post = (signal?: AbortSignal) =>
  new Request(origin + "/", {
    method: "POST",
    headers: { origin, accept: "application/vnd.adeptus.action+json" },
    body: new URLSearchParams({ intent: "save" }),
    signal: signal ?? null,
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
  const site = WebRouter.define({
    router,
    pages: {
      ...pages,
      layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", {})) } },
    },
  })
  const write = vi.fn(() => Effect.succeed("saved"))
  const actions = [ServerActions.bind(page, "save", form, write)]
  const error = expect.objectContaining({
    _tag: "InvalidRoutes",
    intents: [{ intent: "save", routeIds: ["layout", "page"] }],
  })
  expect(() => ServerActions.handler(router.tree, actions)).toThrow(error)
  expect(() => ServerRouter.handler(site, { actions })).toThrow(error)
  expect(() => ServerRouter.handler(site, {})).toThrow(error)
  expect(write).not.toHaveBeenCalled()
})

it("rejects duplicate route ids and allows the same intent on sibling pages", async () => {
  const duplicate = Route.define({ id: "page" })
  const tree = Route.tree([
    { path: "/", route: page },
    { path: "/other", route: duplicate },
  ])
  const save = ServerActions.bind(page, "save", form, () => Effect.succeed("saved"))
  expect(() => ServerActions.handler(tree, [save])).toThrow(
    expect.objectContaining({ _tag: "InvalidRoutes", shared: ["page"] }),
  )
  const sibling = Route.define({ id: "sibling", actions: ({ action }) => ({ save: action({ ...form }) }) })
  const siblings = Route.tree([
    { path: "/", route: page },
    { path: "/other", route: sibling },
  ])
  const dispatch = ServerActions.handler(siblings, [
    save,
    ServerActions.bind(sibling, "save", form, () => Effect.succeed("other")),
  ])
  const response = await Effect.runPromise(dispatch(post()))
  expect(await response.json()).toEqual({ _tag: "Success", value: "saved" })
})

it("shares one configured cache across acquisition, guards and actions, isolated per POST", async () => {
  let reads = 0
  const name = Query.define("actions/request-name", {
    success: Schema.String,
    staleTime: "1 minute",
    fetch: () => Effect.sync(() => String(++reads)),
  })
  const read = Effect.orDie(name.get({}))
  const guarded = Route.define({
    id: "guarded",
    guard: () => Effect.asVoid(read),
    actions: ({ action }) => ({ save: action({ ...form }) }),
  })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", route: guarded }]),
    pages: { guarded: { views: { ready: Page.template(guarded, (_, ui) => ui.el("main", {})) } } },
  })
  const handle = ServerRouter.handler(site, {
    cache: memoryCache,
    requestLayer: () => Layer.merge(platform, Layer.effectDiscard(read)),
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

it.each(["acquisition", "action"] as const)(
  "interrupts a POST during %s and releases the layer once with the actual exit",
  async (step) => {
    const controller = new AbortController()
    const started = Promise.withResolvers<void>()
    const waiting = Effect.andThen(
      Effect.sync(() => started.resolve()),
      Effect.never,
    )
    const released: Array<Exit.Exit<unknown, unknown>> = []
    const services = Layer.effectDiscard(
      Effect.gen(function* () {
        yield* Effect.addFinalizer((exit) =>
          Effect.sync(() => {
            released.push(exit)
          }),
        )
        if (step === "acquisition") yield* waiting
      }),
    )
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
  },
)

it("drains the POST's pending query before releasing the request layer", async () => {
  const events: Array<string> = []
  const started = Promise.withResolvers<void>()
  const controller = new AbortController()
  const lookup = Query.define("actions/slow", {
    success: Schema.String,
    fetch: () =>
      Effect.andThen(
        Effect.sync(() => started.resolve()),
        Effect.never,
      ).pipe(Effect.ensuring(Effect.sync(() => events.push("drained")))),
  })
  const handle = ServerRouter.handler(app, {
    requestLayer: () =>
      Layer.merge(platform, Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("released"))))),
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
  const layout = Route.define({
    id: "layout",
    provides: Layer.effect(
      Viewer,
      Effect.map(Account, (id) => "viewer " + id),
    ),
  })
  const child = Route.define({
    id: "child",
    guard: () => Effect.asVoid(Viewer),
    actions: ({ action }) => ({ save: action({ ...form }) }),
  })
  const unrelated = Route.define({ id: "unrelated", guard: () => Effect.asVoid(Unrelated) })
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
  const layout = Route.define({ id: "layout", provides: Layer.succeed(Viewer, "Ada") })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", layout, index: page }]),
    pages: { ...pages, layout: { views: { ready: Page.template(layout, (_, ui) => ui.el("main", {})) } } },
  })
  const response = ServerRouter.handler(site, {
    requestLayer: () => platform,
    actions: [
      ServerActions.bind(page, "save", form, () =>
        Effect.gen(function* () {
          return (yield* Writer) + (yield* Viewer)
        }),
      ),
    ],
  })(post())
  expectTypeOf<Effect.Services<typeof response>>().toEqualTypeOf<Writer>()
  const result = await Effect.runPromise(Effect.provideService(response, Writer, "saved "))
  expect(await result.json()).toEqual({ _tag: "Success", value: "saved Ada" })
})

it("checks access before acquiring a fresh page service for each SSR request and standalone POST", async () => {
  class Denied extends Schema.TaggedError<Denied>()("Denied", {}) {}
  class Draft extends Context.Service<Draft, string>()("test/Request/Draft") {}
  const opened: string[] = []
  const closed: string[] = []
  const checked: number[] = []
  const editor = Route.define({
    id: "editor",
    params: Schema.Struct({ id: Schema.NumberFromString }),
    guard: ({ params }) =>
      Effect.gen(function* () {
        checked.push(params.id)
        yield* Effect.when(Effect.fail(new Denied()), Effect.succeed(params.id === 0))
      }),
    provides: ({ params }) =>
      Layer.effect(
        Draft,
        Effect.acquireRelease(
          Effect.sync(() => {
            const value = params.id.toFixed(0) + "/" + (opened.length + 1)
            opened.push(value)
            return value
          }),
          (value) =>
            Effect.sync(() => {
              closed.push(value)
            }),
        ),
      ),
    ssr: true,
    dataSchema: Schema.String,
    load: () => Draft,
    actions: ({ action }) => ({ save: action({ ...form }) }),
  })
  const router = routerOf([{ path: "/:id", route: editor }])
  const site = WebRouter.define({
    router,
    pages: {
      editor: { views: { ready: Page.template(editor, ({ data }, ui) => ui.el("main", {}, data)) } },
    },
  })
  const render = ServerRouter.handler(site, {})
  const submit = ServerActions.handler(router.tree, [ServerActions.bind(editor, "save", form, () => Draft)])
  const get = (id: number) => Effect.runPromise(render(new Request(origin + "/" + id)).pipe(Effect.provide(platform)))
  const send = (id: number) =>
    Effect.runPromise(
      submit(
        new Request(origin + "/" + id, {
          method: "POST",
          headers: { origin, accept: "application/vnd.adeptus.action+json" },
          body: new URLSearchParams({ intent: "save" }),
        }),
      ),
    )
  const denied = await get(0)
  await denied.text()
  expect(denied.status).toBe(403)
  expect((await send(0)).status).toBe(403)
  expect(opened).toEqual([])
  expect(await (await get(42)).text()).toContain("42/1")
  expect(await (await get(42)).text()).toContain("42/2")
  expect(await (await send(42)).json()).toEqual({ _tag: "Success", value: "42/3" })
  expect(await (await send(42)).json()).toEqual({ _tag: "Success", value: "42/4" })
  expect(checked).toEqual([0, 0, 42, 42, 42, 42])
  expect(opened).toEqual(["42/1", "42/2", "42/3", "42/4"])
  expect(closed).toEqual(opened)
})

it("keeps service failures distinct from access refusals on SSR and POST", async () => {
  class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}
  const editor = Route.define({
    id: "editor",
    guard: () => Effect.void,
    provides: Layer.effectDiscard(Effect.fail(new Offline())),
    actions: ({ action }) => ({ save: action({ ...form }) }),
  })
  const router = routerOf([{ path: "/", route: editor }])
  const site = WebRouter.define({
    router,
    pages: {
      editor: { views: { ready: Page.template(editor, (_, ui) => ui.el("main", {}, "editor")) } },
    },
  })
  const render = ServerRouter.handler(site, {})
  const submit = ServerActions.handler(router.tree, [
    ServerActions.bind(editor, "save", form, () => Effect.die("must not run")),
  ])
  const document = await Effect.runPromise(render(new Request(origin)).pipe(Effect.provide(platform)))
  const action = await Effect.runPromise(submit(post()))
  expect(await document.text()).not.toContain("Offline")
  expect(await action.text()).not.toContain("Offline")
  expect([document.status, action.status]).toEqual([500, 500])
})
