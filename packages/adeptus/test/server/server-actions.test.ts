import { Context, Effect, Layer, Option, Schema, SchemaGetter } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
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

it("dispatches the native action once after authorization and returns an editable invalid form", async () => {
  const write = vi.fn((id: number, title: string) => Effect.succeed(id + "/" + title))
  const run = (request: Request) => Effect.runPromise(dispatch(request).pipe(Effect.provideService(Writer, write)))
  const rejected = await run(post("ab"))
  expect(rejected.status).toBe(422)
  const html = await rejected.text()
  expect(html).toContain('name="title" value="ab" aria-invalid="true" aria-describedby="field-0-issues"')
  // The schema's own issue, by the field it is about, as an enhanced form's status says it.
  expect(html).toMatch(/<span id="field-0-issues">[^<]*3[^<]*<\/span>/)
  expect(html).toContain('name="viewport"')
  expect(html).not.toContain("not-public")
  expect((await run(post("Valid", "rename", { origin }))).status).toBe(403)
  expect((await run(post("Valid", "rename", { origin: "https://other.test", "x-user": "reader" }))).status).toBe(403)
  expect((await run(post("Valid", "local"))).status).toBe(404)
  expect(write).not.toHaveBeenCalled()
  const saved = await run(post("Comets"))
  expect(saved.status).toBe(303)
  expect(saved.headers.get("location")).toBe("/books/42")
  expect(write.mock.calls).toEqual([[42, "Comets"]])
})

it("takes localhost, 127.0.0.1 and [::1] on the same port as one loopback origin", async () => {
  const write = vi.fn((id: number, title: string) => Effect.succeed(id + "/" + title))
  const run = (url: string, from: HeadersInit) =>
    Effect.runPromise(
      dispatch(
        new Request(url + "/books/42", {
          method: "POST",
          headers: { "x-user": "reader", ...from },
          body: new URLSearchParams({ title: "Comets", intent: "rename" }),
        }),
      ).pipe(Effect.provideService(Writer, write)),
    )
  expect((await run("http://127.0.0.1:3000", { origin: "http://localhost:3000" })).status).toBe(303)
  expect((await run("http://localhost:3000", { origin: "http://[::1]:3000" })).status).toBe(303)
  expect((await run("http://127.0.0.1:3000", { referer: "http://localhost:3000/books/42" })).status).toBe(303)
  for (const origin of ["http://localhost:3001", "https://localhost:3000", "http://example.test:3000", "null"]) {
    const refused = await run("http://127.0.0.1:3000", { origin })
    expect(refused.status).toBe(403)
    expect(await refused.text()).toContain("http://127.0.0.1:3000")
  }
  expect((await run("https://forms.test", { origin: "http://localhost" })).status).toBe(403)
  expect(write).toHaveBeenCalledTimes(3)
})

it("refuses a form over its byte limit with 413 before parsing or running it", async () => {
  const write = vi.fn((id: number, title: string) => Effect.succeed(id + "/" + title))
  const limited = ServerActions.handler(tree, [binding], { maxFormBytes: 64 })
  const run = (body: BodyInit, headers: HeadersInit = {}) =>
    Effect.runPromise(
      limited(
        new Request(origin + "/books/42", {
          method: "POST",
          headers: { origin, "x-user": "reader", "content-type": "application/x-www-form-urlencoded", ...headers },
          body,
        }),
      ).pipe(Effect.provideService(Writer, write)),
    )
  const large = new URLSearchParams({ title: "x".repeat(100), intent: "rename" }).toString()
  expect((await run(large)).status).toBe(413)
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
  const unbounded = await Effect.runPromise(
    limited(new Request(origin + "/books/42", init)).pipe(Effect.provideService(Writer, write)),
  )
  expect(unbounded.status).toBe(413)
  expect((await run("title=Comets&intent=rename")).status).toBe(303)
  expect((await run("%%%", { "content-type": "multipart/form-data" })).status).toBe(400)
  expect(write).toHaveBeenCalledTimes(1)
  // The default accepts an ordinary form.
  expect((await Effect.runPromise(dispatch(post("Comets")).pipe(Effect.provideService(Writer, write)))).status).toBe(
    303,
  )
})

it("uses the declared codecs for enhanced success and domain failure", async () => {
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
  try {
    const submit = (title: string) => {
      const formData = new FormData()
      formData.set("title", title)
      return form.run({ url: new URL("/books/42", origin), intent: "rename", formData })
    }
    expect(await Effect.runPromise(submit("Comets"))).toBe("42/Comets")
    expect(await Effect.runPromise(Effect.flip(submit("Reserved")))).toBe("already taken")
    expect(writes).toBe(2)
    transport.mockResolvedValueOnce(new Response("Service unavailable", { status: 503 }))
    expect(await Effect.runPromise(Effect.flip(submit("Comets")))).toBeInstanceOf(FormRequestError)
    expect(writes).toBe(2)
  } finally {
    transport.mockRestore()
  }
})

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

it("passes the owner's decoded params and search to its callback exactly once", async () => {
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
  const response = await Effect.runPromise(
    serve(
      new Request(origin + "/42/edit?revision=8", {
        method: "POST",
        headers: { origin, accept: "application/vnd.adeptus.action+json" },
        body: new URLSearchParams({ title: "Comets", intent: "rename" }),
      }),
    ),
  )
  expect(await response.json()).toEqual({ _tag: "Success", value: "50" })
  expect(decoded.mock.calls).toEqual([["42"], ["8"]])
})

it.each([true, false])("requires action services missing from a possible owner (%s)", async (scopedOwner) => {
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
  const response = await Effect.runPromise(Effect.provideService(submit, Principal, "application"))
  expect(await response.json()).toEqual({ _tag: "Success", value: scopedOwner ? "route" : "application" })
})

it("uses the route Layer's service and releases it when the request disconnects", async () => {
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
  const pending = Effect.runPromiseExit(serve(req))
  expect(await started.promise).toBe("reader")
  cancel.abort()
  expect((await pending)._tag).toBe("Failure")
  expect(closed).toHaveBeenCalledTimes(1)
})

it("interrupts the action and its pending Store query together before releasing request services", async () => {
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
  const run = Effect.runPromiseExit(serve(req).pipe(Effect.provide(layer)))
  await started.promise
  cancel.abort()
  expect((await run)._tag).toBe("Failure")
  expect(released).toHaveBeenCalledTimes(1)
})
