import { Context, Effect, Fiber, Layer, Option, Schema, SchemaGetter } from "effect"
import { expect, expectTypeOf, it, vi } from "@effect/vitest"
import { FormAction, FormRequestError, Query, Route } from "../../src"
import { CurrentRequest, ServerActions } from "../../src/server"

class Writer extends Context.Service<Writer, (id: number, value: string) => Effect.Effect<string, string>>()(
  "test/FormAction/Writer",
) {}
const origin = "https://forms.test"
const form = FormAction.define({
  input: Schema.Struct({ title: Schema.String.check(Schema.isMinLength(3)) }),
  success: Schema.String,
  error: Schema.String,
})
const book = Route.define({
  id: "book",
  params: Schema.Struct({ id: Schema.NumberFromString }),
  load: () => Effect.succeed(""),
  guard: () =>
    Effect.gen(function* () {
      const request = yield* CurrentRequest
      if (!Option.isSome(request) || !request.value.headers.has("x-user")) return yield* Effect.fail("signed out")
    }),
  actions: ({ action }) => ({ rename: action({ ...form }), local: action({ run: () => Effect.succeed("local") }) }),
})
const tree = Route.tree([{ path: "/books/:id", route: book }])
const binding = ServerActions.bind(
  book,
  "rename",
  form,
  ({ params, input }) => Effect.flatMap(Writer, (save) => save(params.id, input.title)),
  { fields: ["title"] },
)
const dispatch = ServerActions.handler(tree, [binding])

function post(title: string, intent = "rename", headers: HeadersInit = { origin, "x-user": "reader" }) {
  return new Request(origin + "/books/42", {
    method: "POST",
    headers,
    body: new URLSearchParams({ title, intent, privateField: "not-public" }),
  })
}

it.effect("dispatches the native action once after authorization and returns an editable invalid form", () =>
  Effect.gen(function* () {
    const write = vi.fn((id: number, title: string) => Effect.succeed(id + "/" + title))
    const run = (request: Request) => dispatch(request).pipe(Effect.provideService(Writer, write))
    const rejected = yield* run(post("ab"))
    expect(rejected.status).toBe(422)
    const html = yield* Effect.promise(() => rejected.text())
    expect(html).toContain('name="title" value="ab" aria-invalid="true" aria-describedby="field-0-issues"')
    // The schema's own issue, by the field it is about, as an enhanced form's status says it.
    expect(html).toMatch(/<span id="field-0-issues">[^<]*3[^<]*<\/span>/)
    expect(html).toContain('name="viewport"')
    expect(html).not.toContain("not-public")
    expect((yield* run(post("Valid", "rename", { origin }))).status).toBe(403)
    expect((yield* run(post("Valid", "rename", { origin: "https://other.test", "x-user": "reader" }))).status).toBe(403)
    expect((yield* run(post("Valid", "local"))).status).toBe(404)
    expect(write).not.toHaveBeenCalled()
    const saved = yield* run(post("Comets"))
    expect(saved.status).toBe(303)
    expect(saved.headers.get("location")).toBe("/books/42")
    expect(write.mock.calls).toEqual([[42, "Comets"]])
  }),
)

it.effect("takes localhost, 127.0.0.1 and [::1] on the same port as one loopback origin", () =>
  Effect.gen(function* () {
    const write = vi.fn((id: number, title: string) => Effect.succeed(id + "/" + title))
    const run = (url: string, from: HeadersInit) =>
      dispatch(
        new Request(url + "/books/42", {
          method: "POST",
          headers: { "x-user": "reader", ...from },
          body: new URLSearchParams({ title: "Comets", intent: "rename" }),
        }),
      ).pipe(Effect.provideService(Writer, write))
    expect((yield* run("http://127.0.0.1:3000", { origin: "http://localhost:3000" })).status).toBe(303)
    expect((yield* run("http://localhost:3000", { origin: "http://[::1]:3000" })).status).toBe(303)
    expect((yield* run("http://127.0.0.1:3000", { referer: "http://localhost:3000/books/42" })).status).toBe(303)
    for (const origin of ["http://localhost:3001", "https://localhost:3000", "http://example.test:3000", "null"]) {
      const refused = yield* run("http://127.0.0.1:3000", { origin })
      expect(refused.status).toBe(403)
      expect(yield* Effect.promise(() => refused.text())).toContain("http://127.0.0.1:3000")
    }
    expect((yield* run("https://forms.test", { origin: "http://localhost" })).status).toBe(403)
    expect(write).toHaveBeenCalledTimes(3)
  }),
)

it.effect("refuses a form over its byte limit with 413 before parsing or running it", () =>
  Effect.gen(function* () {
    const write = vi.fn((id: number, title: string) => Effect.succeed(id + "/" + title))
    const limited = ServerActions.handler(tree, [binding], { maxFormBytes: 64 })
    const run = (body: BodyInit, headers: HeadersInit = {}) =>
      limited(
        new Request(origin + "/books/42", {
          method: "POST",
          headers: { origin, "x-user": "reader", "content-type": "application/x-www-form-urlencoded", ...headers },
          body,
        }),
      ).pipe(Effect.provideService(Writer, write))
    const large = new URLSearchParams({ title: "x".repeat(100), intent: "rename" }).toString()
    expect((yield* run(large)).status).toBe(413)
    // A body that says nothing of its length is counted as it streams.
    const streamed = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new TextEncoder().encode("title=" + "y".repeat(32) + "&")),
    })
    // Node's Request requires duplex for a stream body.
    const init: RequestInit & { readonly duplex: "half" } = {
      method: "POST",
      headers: { origin, "x-user": "reader", "content-type": "application/x-www-form-urlencoded" },
      body: streamed,
      duplex: "half",
    }
    const unbounded = yield* limited(new Request(origin + "/books/42", init)).pipe(Effect.provideService(Writer, write))
    expect(unbounded.status).toBe(413)
    expect((yield* run("title=Comets&intent=rename")).status).toBe(303)
    expect((yield* run("%%%", { "content-type": "multipart/form-data" })).status).toBe(400)
    expect(write).toHaveBeenCalledTimes(1)
    // The default accepts an ordinary form.
    expect((yield* dispatch(post("Comets")).pipe(Effect.provideService(Writer, write))).status).toBe(303)
  }),
)

it.effect("uses the declared codecs for enhanced success and domain failure", () =>
  Effect.gen(function* () {
    let writes = 0
    const write = (id: number, title: string) => {
      writes++
      return title === "Reserved" ? Effect.fail("already taken") : Effect.succeed(id + "/" + title)
    }
    const transport = vi.spyOn(globalThis, "fetch").mockImplementation((path, init) => {
      const request = new Request(path, init)
      request.headers.set("origin", origin)
      request.headers.set("x-user", "reader")
      return Effect.runPromise(dispatch(request).pipe(Effect.provideService(Writer, write)))
    })
    yield* Effect.addFinalizer(() => Effect.sync(() => transport.mockRestore()))
    const submit = (title: string) => {
      const formData = new FormData()
      formData.set("title", title)
      return form.run({ url: new URL("/books/42", origin), intent: "rename", formData })
    }
    expect(yield* submit("Comets")).toBe("42/Comets")
    expect(yield* Effect.flip(submit("Reserved"))).toBe("already taken")
    expect(writes).toBe(2)
    transport.mockResolvedValueOnce(new Response("Service unavailable", { status: 503 }))
    expect(yield* Effect.flip(submit("Comets"))).toBeInstanceOf(FormRequestError)
    expect(writes).toBe(2)
  }),
)

it("checks the binding against the actual route contract before serving", () => {
  const other = FormAction.define({ input: form.input, success: form.success, error: form.error })
  expect(() =>
    ServerActions.handler(tree, [ServerActions.bind(book, "rename", other, () => Effect.succeed("other"))]),
  ).toThrow(expect.objectContaining({ _tag: "InvalidDeclaration", reason: "contract-mismatch" }))
})

it("accepts a copied form only with the three codecs of the declared contract", () => {
  expect(() =>
    ServerActions.handler(tree, [ServerActions.bind(book, "rename", { ...form }, () => Effect.never)]),
  ).not.toThrow()
  for (const changed of [
    { ...form, input: Schema.Struct({ title: Schema.String }) },
    { ...form, success: Schema.String.check(Schema.isMinLength(4)) },
    { ...form, error: Schema.String.check(Schema.isMinLength(4)) },
  ]) {
    const copied = ServerActions.bind(book, "rename", changed, () => Effect.never)
    expect(() => ServerActions.handler(tree, [copied])).toThrow(
      expect.objectContaining({ _tag: "InvalidDeclaration", reason: "contract-mismatch" }),
    )
    const changedOwner = Route.define({
      id: "changed",
      load: () => Effect.void,
      actions: ({ action }) => ({ rename: action(changed) }),
    })
    const original = ServerActions.bind(changedOwner, "rename", form, () => Effect.never)
    expect(() => ServerActions.handler(Route.tree([{ path: "/", route: changedOwner }]), [original])).toThrow(
      expect.objectContaining({ _tag: "InvalidDeclaration", reason: "contract-mismatch" }),
    )
  }
})

it("rejects a binding copied onto a different descriptor that declares the same form", () => {
  const other = Route.define({
    id: "other",
    params: Schema.Struct({ id: Schema.String }),
    load: () => Effect.void,
    actions: ({ action }) => ({ rename: action({ ...form }) }),
  })
  const routes = Route.tree([{ path: "/other/:id", route: other }])
  // @ts-expect-error A spread loses the bound executor and its owner.
  expect(() => ServerActions.handler(routes, [{ ...binding, route: other }])).toThrow("ServerActions.bind")
})

it.effect("passes the owner's decoded params and search to its callback exactly once", () =>
  Effect.gen(function* () {
    const decoded = vi.fn((value: string) => Number(value))
    const number = Schema.String.pipe(
      Schema.decodeTo(Schema.Number, {
        decode: SchemaGetter.transformEffect((value) => Effect.sync(() => decoded(value))),
        encode: SchemaGetter.transform(String),
      }),
    )
    const parent = Route.define({
      id: "owner",
      params: Schema.Struct({ id: number }),
      search: Schema.Struct({ revision: number }),
      load: () => Effect.void,
      actions: ({ action }) => ({ rename: action({ ...form }) }),
    })
    const child = Route.define({ id: "child", params: Schema.Struct({ id: Schema.String }), load: () => Effect.void })
    const serve = ServerActions.handler(
      Route.tree([{ path: "/:id", layout: parent, children: [{ path: "edit", route: child }] }]),
      [
        ServerActions.bind(parent, "rename", form, ({ params, search }) =>
          Effect.succeed((params.id + search.revision).toFixed()),
        ),
      ],
    )
    const response = yield* serve(
      new Request(origin + "/42/edit?revision=8", {
        method: "POST",
        headers: { origin, accept: "application/vnd.adeptus.action+json" },
        body: new URLSearchParams({ title: "Comets", intent: "rename" }),
      }),
    )
    expect(yield* Effect.promise(() => response.json())).toEqual({ _tag: "Success", value: "50" })
    expect(decoded.mock.calls).toEqual([["42"], ["8"]])
  }),
)

it.effect.each([true, false])("requires action services missing from a possible owner (%s)", (scopedOwner) =>
  Effect.gen(function* () {
    class Principal extends Context.Service<Principal, string>()("test/FormAction/Conditional") {}
    const scoped = Route.define({
      id: "scoped",
      load: () => Effect.void,
      provides: Layer.succeed(Principal, "route"),
      actions: ({ action }) => ({ rename: action({ ...form }) }),
    })
    const unscoped = Route.define({
      id: "open",
      load: () => Effect.void,
      actions: ({ action }) => ({ rename: action({ ...form }) }),
    })
    const owner = scopedOwner ? scoped : unscoped
    const serve = ServerActions.handler(Route.tree([{ path: "/", route: owner }]), [
      ServerActions.bind(owner, "rename", form, () => Effect.service(Principal)),
    ])
    const submit = serve(
      new Request(origin, {
        method: "POST",
        headers: { origin, accept: "application/vnd.adeptus.action+json" },
        body: new URLSearchParams({ title: "Comets", intent: "rename" }),
      }),
    )
    expectTypeOf<Effect.Services<typeof submit>>().toEqualTypeOf<Principal>()
    const response = yield* Effect.provideService(submit, Principal, "application")
    expect(yield* Effect.promise(() => response.json())).toEqual({
      _tag: "Success",
      value: scopedOwner ? "route" : "application",
    })
  }),
)

it.effect("uses the route Layer's service and releases it when the request disconnects", () =>
  Effect.gen(function* () {
    class Principal extends Context.Service<Principal, string>()("test/FormAction/Principal") {}
    class ReadOnly extends Context.Service<ReadOnly, string>()("test/FormAction/Reader") {}
    const started = Promise.withResolvers<string>()
    const closed = vi.fn()
    const scoped = Route.define({
      id: "scoped",
      provides: Layer.effect(
        Principal,
        Effect.acquireRelease(Effect.succeed("reader"), () => Effect.sync(closed)),
      ),
      load: () => Effect.map(ReadOnly, (title) => title),
      actions: ({ action }) => ({ rename: action({ ...form }) }),
    })
    const serve = ServerActions.handler(Route.tree([{ path: "/scoped", route: scoped }]), [
      ServerActions.bind(scoped, "rename", form, () =>
        Effect.gen(function* () {
          started.resolve(yield* Principal)
          return yield* Effect.never
        }),
      ),
    ])
    const cancel = new AbortController()
    const req = new Request(origin + "/scoped", {
      method: "POST",
      headers: { origin },
      body: new URLSearchParams({ title: "Comets", intent: "rename" }),
      signal: cancel.signal,
    })
    const pending = yield* Effect.forkDetach(serve(req))
    expect(yield* Effect.promise(() => started.promise)).toBe("reader")
    cancel.abort()
    expect((yield* Fiber.await(pending))._tag).toBe("Failure")
    expect(closed).toHaveBeenCalledTimes(1)
  }),
)

it.effect("interrupts the action and its pending Store query together before releasing request services", () =>
  Effect.gen(function* () {
    class Lookup extends Query.Service<Lookup>()("test/FormAction/Lookup", {
      success: Schema.String,
      error: Schema.String,
    }) {}
    const started = Promise.withResolvers<void>()
    const released = vi.fn()
    const layer = Lookup.toLayer(() =>
      Effect.andThen(
        Effect.sync(() => started.resolve()),
        Effect.never,
      ).pipe(Effect.ensuring(Effect.sync(released))),
    )
    const serve = ServerActions.handler(tree, [
      ServerActions.bind(book, "rename", form, () =>
        Lookup.get({}).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)),
      ),
    ])
    const cancel = new AbortController()
    const req = new Request(post("Comets"), { signal: cancel.signal })
    const run = yield* Effect.forkDetach(serve(req).pipe(Effect.provide(layer)))
    yield* Effect.promise(() => started.promise)
    cancel.abort()
    expect((yield* Fiber.await(run))._tag).toBe("Failure")
    expect(released).toHaveBeenCalledTimes(1)
  }),
)
