import { Effect, Fiber, Layer, PubSub, Schema } from "effect"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { FormAction, FormRequestError, Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Page } from "../../src/web"
import { memoryCache } from "../support/defaults"
import { headless } from "../support/headless"

const origin = "https://issues.test"
const accept = "application/vnd.adeptus.action+json"
const create = FormAction.define({
  input: Schema.Struct({ title: Schema.NonEmptyString }),
  success: Schema.Struct({ id: Schema.NumberFromString }),
  error: Schema.String,
})
const editor = Page.define({ path: "/new", actions: { create }, view: (_, ui) => ui.el("form", {}) })
const detail = Page.define({
  path: "/issues/:id",
  params: { id: Schema.NumberFromString },
  load: ({ params }) => Effect.succeed(params.id),
  view: (_, ui) => ui.el("p", {}),
})
const app = App.define({ pages: [editor, detail] })
const post = (enhanced: boolean, title = "Saved") =>
  new Request(origin + "/new", {
    method: "POST",
    headers: { origin, accept: enhanced ? accept : "text/html" },
    body: new URLSearchParams({ intent: "create", title }),
  })
const write = () => Effect.succeed({ id: 42 })

afterEach(() => {
  vi.restoreAllMocks()
})

it.each([false, true])("redirects only explicit successful POSTs (enhanced: %s)", async (enhanced) => {
  const redirect = vi.fn(({ id }: { id: number }) => "issues/" + id + "?saved=1#title")
  const actions = ServerActions.forPage(
    editor,
    {
      create: ({ input }) => (input.title === "Taken" ? Effect.fail("taken") : write()),
    },
    { create: { redirect } },
  )
  const entry = createServerEntry(app, { actions })
  for (const title of ["", "Taken"]) {
    const failed = await entry.handleRequest(post(enhanced, title))
    expect(failed?.status).toBe(422)
    expect(failed?.headers.has("location")).toBe(false)
  }
  const saved = await entry.handleRequest(post(enhanced))
  expect(redirect.mock.calls).toEqual([[{ id: 42 }]])
  expect(saved?.status).toBe(enhanced ? 200 : 303)
  expect(saved?.headers.get("location")).toBe("/issues/42?saved=1#title")
  if (enhanced) expect(await saved?.json()).toEqual({ _tag: "Success", value: { id: "42" } })

  const plain = createServerEntry(app, { actions: [ServerActions.bind(editor, "create", write)] })
  const result = await plain.handleRequest(post(enhanced))
  expect(result?.headers.get("location")).toBe(enhanced ? null : "/new")
})

const invalidDestinations = [
  "//other.test/",
  "https://[",
  "javascript:alert(1)",
  "blob:" + origin + "/id",
  "https://user@issues.test/",
]

it("refuses a fixed destination off this origin when it is bound, before any write", () => {
  for (const redirect of invalidDestinations) {
    const refused = expect.objectContaining({
      _tag: "InvalidDeclaration",
      reason: "path-not-same-origin",
      subject: redirect,
    })
    expect(() => ServerActions.bind(editor, "create", write, { redirect })).toThrow(refused)
    expect(() => ServerActions.forPage(editor, { create: write }, { create: { nativeRedirect: redirect } })).toThrow(
      refused,
    )
    expect(() => ServerActions.service(editor, { create: { redirect } })).toThrow(refused)
  }
})

it.each([false, true])(
  "drops a chosen destination off this origin after the write instead of failing it (enhanced: %s)",
  async (enhanced) => {
    for (const to of invalidDestinations) {
      const saved = vi.fn(write)
      const entry = createServerEntry(app, {
        actions: [ServerActions.bind(editor, "create", saved, { redirect: () => to })],
      })
      const response = await entry.handleRequest(post(enhanced))
      expect(saved).toHaveBeenCalledOnce()
      expect(response?.status).toBe(enhanced ? 200 : 303)
      expect(response?.headers.get("location")).toBe(enhanced ? null : "/new")
    }
  },
)

it("can redirect native forms while enhanced forms revalidate in place", async () => {
  const nativeRedirect = vi.fn(({ id }: { id: number }) => "/issues/" + id)
  const actions = ServerActions.forPage(editor, { create: write }, { create: { nativeRedirect } })
  const entry = createServerEntry(app, { actions })
  const enhanced = await entry.handleRequest(post(true))
  expect(enhanced?.status).toBe(200)
  expect(enhanced?.headers.has("location")).toBe(false)
  expect(nativeRedirect).not.toHaveBeenCalled()
  const native = await entry.handleRequest(post(false))
  expect(native?.status).toBe(303)
  expect(native?.headers.get("location")).toBe("/issues/42")
  expect(nativeRedirect).toHaveBeenCalledOnce()
})

it("selects just the native override and keeps double-slash paths on the same host", async () => {
  const redirect = vi.fn(() => origin + "//issues/42")
  const actions = ServerActions.forPage(editor, { create: write }, { create: { redirect, nativeRedirect: "/issues" } })
  const entry = createServerEntry(app, { actions })
  const native = await entry.handleRequest(post(false))
  expect(native?.status).toBe(303)
  expect(native?.headers.get("location")).toBe("/issues")
  expect(redirect).not.toHaveBeenCalled()
  const enhanced = await entry.handleRequest(post(true))
  expect(enhanced?.status).toBe(200)
  expect(enhanced?.headers.get("location")).toBe(origin + "//issues/42")
  expect(redirect).toHaveBeenCalledOnce()
})

it("drops an invalid native override without falling back to the shared redirect", async () => {
  const actions = ServerActions.forPage(
    editor,
    { create: write },
    { create: { redirect: "/", nativeRedirect: () => "//other.test" } },
  )
  const entry = createServerEntry(app, { actions })
  const native = await entry.handleRequest(post(false))
  expect(native?.status).toBe(303)
  expect(native?.headers.get("location")).toBe("/new")
  expect((await entry.handleRequest(post(true)))?.headers.get("location")).toBe("/")
})

it.each(invalidDestinations)("rejects an invalid Location on a valid enhanced success (%s)", async (location) => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json(
      { _tag: "Success", value: { id: "42" } },
      {
        headers: { "content-type": accept, location },
      },
    ),
  )
  const result = create.run({ url: new URL("/new", origin), intent: "create", formData: new FormData() })
  expect(await Effect.runPromise(Effect.flip(result))).toBeInstanceOf(FormRequestError)
})

const serve = (dispatch: (request: Request) => Promise<Response> | undefined) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const request = new Request(url, init)
    request.headers.set("origin", origin)
    return dispatch(request)!
  })

it("replaces the deleted entry, skips its reads and refreshes the cached destination and its resources", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      let count = 1
      const reads: string[] = []
      const delayed = Promise.withResolvers<void>()
      const read = (name: string) =>
        Query.define("redirect/" + name, {
          success: Schema.Number,
          staleTime: "1 hour",
          fetch: () =>
            Effect.promise(async () => {
              reads.push(name)
              if (name === "summary" && !count) await delayed.promise
              return count
            }),
        })
      const list = read("list")
      const summary = read("summary")
      const issue = read("issue")
      const activity = read("activity")
      const home = Page.define({
        path: "/",
        query: () => Route.query(list, {}),
        resources: () => ({ summary: Route.query(summary, {}) }),
        view: (_, ui) => ui.el("p", {}),
      })
      const page = Page.define({
        path: "/issue",
        query: () => Route.query(issue, {}),
        resources: () => ({ activity: Route.query(activity, {}) }),
        actions: {
          remove: FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.Never }),
        },
        view: (_, ui) => ui.el("form", {}),
      })
      const site = App.define({ pages: [home, page] })
      const actions = ServerActions.forPage(
        page,
        {
          remove: () =>
            Effect.sync(() => {
              count = 0
              return true
            }),
        },
        { remove: { redirect: "/" } },
      )
      const transport = serve(createServerEntry(site, { actions }).handleRequest)
      const memory = yield* Navigation.makeMemory(origin + "/")
      const router = yield* Router.make({ routes: site.tree }).pipe(
        Effect.provideService(Navigation.Navigation, memory.backend),
      )
      const shown = () => router.snapshot().screen
      yield* router.firstScreen
      yield* Effect.promise(() => expect.poll(shown).toMatchObject({ resources: { summary: { value: 1 } } }))
      yield* router.navigate("/issue")
      yield* Effect.promise(() => expect.poll(shown).toMatchObject({ resources: { activity: { value: 1 } } }))
      reads.length = 0
      const body = new FormData()
      body.set("intent", "remove")
      expect(yield* router.submit("/issue", body)).toBe(true)
      yield* Effect.promise(() => expect.poll(() => shown().href).toBe("/"))
      expect(shown()).toMatchObject({ data: 0, resources: { summary: { _tag: "Loading" } } })
      delayed.resolve()
      yield* Effect.promise(() =>
        expect.poll(shown).toMatchObject({ href: "/", data: 0, resources: { summary: { value: 0 } } }),
      )
      expect(memory.entries()).toEqual(["/", "/"])
      expect(reads.sort()).toEqual(["list", "summary"])
      expect(transport).toHaveBeenCalledTimes(1)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(memoryCache, headless))),
  ))

it("shows the destination's load failure instead of keeping a form that already succeeded", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const missing = Page.define({
        path: "/missing",
        load: () => Effect.fail("Missing"),
        view: (_, ui) => ui.el("p", {}),
      })
      const site = App.define({ pages: [editor, missing] })
      const actions = ServerActions.forPage(editor, { create: write }, { create: { redirect: "/missing" } })
      serve(createServerEntry(site, { actions }).handleRequest)
      const router = yield* Router.make({ routes: site.tree })
      yield* router.firstScreen
      expect(yield* router.act(editor, "create", "/new", { title: "Saved" })).toEqual({ id: 42 })
      yield* Effect.promise(() =>
        expect
          .poll(() => router.snapshot().screen)
          .toMatchObject({
            _tag: "Failed",
            href: "/missing",
            error: { _tag: "LoadFailed", error: "Missing" },
          }),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(memoryCache, headless, Navigation.layerMemory(origin + "/new"))),
    ),
  ))

it("keeps the decoded result and lets a newer navigation win over a late POST", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const wait = Promise.withResolvers<void>()
      const writing = Promise.withResolvers<void>()
      const actions = ServerActions.forPage(
        editor,
        {
          create: () =>
            Effect.promise(async () => {
              writing.resolve()
              await wait.promise
              return { id: 42 }
            }),
        },
        { create: { redirect: (result) => "/issues/" + result.id } },
      )
      serve(createServerEntry(app, { actions }).handleRequest)
      const router = yield* Router.make({ routes: app.tree })
      yield* router.firstScreen
      const save = () => router.act(editor, "create", "/new", { title: "New" })
      const sent = yield* Effect.forkChild(save())
      yield* Effect.promise(() => writing.promise)
      yield* router.navigate("/issues/5")
      wait.resolve()
      expect(yield* Fiber.join(sent)).toEqual({ id: 42 })
      yield* Effect.yieldNow
      expect(router.snapshot().screen.href).toBe("/issues/5")
      yield* router.navigate("/new")
      expect(yield* save()).toEqual({ id: 42 })
      yield* Effect.promise(() =>
        expect.poll(() => router.snapshot().screen).toMatchObject({ href: "/issues/42", data: 42 }),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(memoryCache, headless, Navigation.layerMemory(origin + "/new"))),
    ),
  ))

it("does not re-read an explicitly invalidated source while its destination waits for a guard", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const reached = Promise.withResolvers<void>()
      const wait = Promise.withResolvers<void>()
      const old = Query.tag("removed")
      const load = vi.fn(() => Effect.succeed("old"))
      const source = Route.define({
        id: "source",
        key: () => "old",
        tags: () => [old],
        staleTime: "1 hour",
        load,
        actions: ({ action }) => ({
          save: action({ ...create, optimistic: () => "saving", invalidates: () => [old] }),
        }),
      })
      const guarded = Route.define({
        id: "guarded",
        guard: () =>
          Effect.andThen(
            Effect.promise(() => {
              reached.resolve()
              return wait.promise
            }),
            Route.redirect("/next"),
          ),
        load: () => Effect.void,
      })
      let value = "before"
      const next = Route.define({ id: "next", staleTime: "1 hour", load: () => Effect.succeed(value) })
      const routes = Route.tree([
        { path: "/", route: source },
        { path: "/guarded", route: guarded },
        { path: "/next", route: next },
      ])
      const dispatch = ServerActions.handler(routes, [
        ServerActions.bind(
          source,
          "save",
          create,
          () =>
            Effect.sync(() => {
              value = "after"
              return { id: 42 }
            }),
          { redirect: "/guarded" },
        ),
      ])
      serve((request) => Effect.runPromise(dispatch(request)))
      const memory = yield* Navigation.makeMemory(origin + "/next")
      const router = yield* Router.make({ routes }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
      yield* router.firstScreen
      expect(router.snapshot().screen).toMatchObject({ href: "/next", data: "before" })
      yield* router.navigate("/")
      const expired = yield* router.store.expirations
      yield* router.act(source, "save", "/", { title: "saved" })
      yield* Effect.promise(() => reached.promise)
      expect(load).toHaveBeenCalledTimes(1)
      wait.resolve()
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/next"))
      expect((yield* PubSub.take(expired)).keys).toContain("old")
      expect(router.snapshot().screen).toMatchObject({ href: "/next", data: "after" })
      expect(memory.entries()).toEqual(["/next", "/next"])
      expect(load).toHaveBeenCalledTimes(1)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(memoryCache, headless))),
  ))

it("does not follow an older submit while a newer submit of the same intent is pending", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      const writing = vi.fn((title: string) =>
        Effect.promise(async () => {
          const older = title === "first"
          await (older ? first : second).promise
          return { id: older ? 1 : 2 }
        }),
      )
      const actions = ServerActions.forPage(
        editor,
        {
          create: ({ input }) => writing(input.title),
        },
        { create: { redirect: (result) => "/issues/" + result.id } },
      )
      serve(createServerEntry(app, { actions }).handleRequest)
      const router = yield* Router.make({ routes: app.tree })
      yield* router.firstScreen
      const submit = (title: string) => Effect.forkChild(router.act(editor, "create", "/new", { title }))
      const older = yield* submit("first")
      yield* Effect.promise(() => expect.poll(() => writing.mock.calls.length).toBe(1))
      const newer = yield* submit("second")
      yield* Effect.promise(() => expect.poll(() => writing.mock.calls.length).toBe(2))
      first.resolve()
      expect(yield* Fiber.join(older)).toEqual({ id: 1 })
      expect(router.snapshot().screen.href).toBe("/new")
      second.resolve()
      expect(yield* Fiber.join(newer)).toEqual({ id: 2 })
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/issues/2"))
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(memoryCache, headless, Navigation.layerMemory(origin + "/new"))),
    ),
  ))
