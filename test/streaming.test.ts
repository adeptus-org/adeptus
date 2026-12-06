// A first screen streamed from a server: the page at once, its resources that are
// queries after it in the same response, adopted by the client instead of fetched.
import { Deferred, Effect, Layer, Queue, Schema, Stream } from "effect"
import type { Cause } from "effect"
import { parseHTML } from "linkedom"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../src/router"
import { Navigation, Store } from "../src/router/advanced"
import { LateEntry, ServerPayload, ServerRouter } from "../src/router/server"
import { Page } from "../src/router/web"
import type { AnyRoute, RouterService } from "../src/router"

class NotesMissing extends Schema.TaggedError<NotesMissing>()("NotesMissing", { artwork: Schema.String }) {}

/** A server and its two queries: the project, fast; its notes, held until let go. */
function app() {
  const fetches = { project: 0, notes: 0 }
  const gate = Effect.runSync(Deferred.make<void>())
  let failNotes = false
  class ProjectOf extends Query.Service<ProjectOf>()("test/stream/ProjectOf", {
    args: { id: Schema.String },
    success: Schema.Struct({ id: Schema.String, artwork: Schema.String }),
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ id }) => Effect.sync(() => (fetches.project++, { id, artwork: `art-${id}` })))
  }
  class NotesOf extends Query.Service<NotesOf>()("test/stream/NotesOf", {
    args: { artwork: Schema.String },
    success: Schema.Array(Schema.String),
    error: NotesMissing,
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ artwork }) =>
      Effect.gen(function*() {
        fetches.notes++
        yield* Deferred.await(gate)
        if (failNotes) return yield* new NotesMissing({ artwork })
        return [`note of ${artwork}`]
      })
    )
  }
  class MembersOf extends Query.Service<MembersOf>()("test/stream/MembersOf", { success: Schema.Array(Schema.String), staleTime: "1 minute", clientOnly: true }) {
    static readonly layer = this.toLayer(() => Effect.sync(() => (fetches.project += 100, ["someone"])))
  }
  const project = Route.define("/p/:id", {
    id: "project",
    params: Schema.Struct({ id: Schema.String }),
    load: ({ params }) => Route.query(ProjectOf, { id: params.id }),
    resources: ({ data }) => ({
      notes: Route.query(NotesOf, { artwork: data.artwork }),
      // A query of the client's alone: never run on the server.
      members: Route.query(MembersOf, {}),
    }),
  })
  const other = Route.define("/other", { id: "other", load: () => Effect.succeed("other") })
  const routes = [project, other] as const
  const pages = [
    Page.of(project, { views: { ready: (props) => props.document.createTextNode(`project ${props.data.id}`) } }),
    Page.of(other, { views: { ready: (props) => props.document.createTextNode(props.data) } }),
  ]
  const handle = ServerRouter.handler({
    routes,
    pages,
    template: `<!doctype html><html><body><main id="view"></main><script type="module" src="/main.js"></script></body></html>`,
    dom: (html) => parseHTML(html),
  })
  const services = Layer.mergeAll(ProjectOf.layer, NotesOf.layer, MembersOf.layer)
  return { fetches, gate, failNotes: () => (failNotes = true), NotesOf, routes, handle, services }
}

/** Reads a response's body chunk by chunk, as the bytes arrive. */
const chunks = (response: Response) => {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  return {
    next: () => reader.read().then((chunk) => chunk.done ? null : decoder.decode(chunk.value)),
    cancel: () => reader.cancel(),
  }
}
const payloadIn = (html: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(html.match(/<script id="router-state" type="application\/json">(.*?)<\/script>/s)![1]!)
const lateIn = (html: string) =>
  [...html.matchAll(/<script type="application\/json" data-router-late>(.*?)<\/script>/gs)].map((m) =>
    Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))(m[1]!)
  )

const resourcesOf = (router: RouterService<AnyRoute>): Readonly<Record<string, { readonly _tag: string; readonly error?: any }>> | null => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.resources : null
}

/** The client: a router hydrated from the payload, its late entries offered by the test. */
const client = (a: ReturnType<typeof app>, payload: ServerPayload, late: Queue.Queue<LateEntry, Cause.Done>) =>
  Effect.gen(function*() {
    const memory = yield* Navigation.makeMemory(`https://app.test${payload.href}`)
    const router = yield* Router.make({
      routes: a.routes,
      hydrate: { identity: payload.identity, entries: payload.entries, render: payload.render, pending: payload.pending, late: Stream.fromQueue(late) },
    }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    return { router, memory }
  })

const runClient = <A>(a: ReturnType<typeof app>, body: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(Layer.mergeAll(Store.layerMemory, a.services))) as Effect.Effect<A, unknown, never>)

describe("streaming a first screen's resources", () => {
  it("a) the page arrives before its notes, the notes follow in the same response, loaded once, on the server", async () => {
    const a = app()
    const response = await Effect.runPromise(a.handle(new Request("https://app.test/p/1")).pipe(Effect.provide(a.services)))
    const body = chunks(response)
    const first = (await body.next())!
    // The page is drawn, its notes pending: nothing waited for them.
    expect(first).toContain("project 1")
    const payload = payloadIn(first)
    expect(payload.pending).toEqual([{ key: 'query:test/stream/NotesOf:{"artwork":"art-1"}', query: "test/stream/NotesOf" }])
    expect(first).not.toContain("data-router-late")
    await Effect.runPromise(Deferred.succeed(a.gate, undefined))
    let rest = ""
    for (let chunk = await body.next(); chunk !== null; chunk = await body.next()) rest += chunk
    const [late] = lateIn(rest)
    expect(late).toMatchObject({ render: payload.render, entry: { result: { _tag: "Success", value: ["note of art-1"] } } })
    expect(rest).toMatch(/<\/body><\/html>$/)
    expect(a.fetches).toEqual({ project: 1, notes: 1 })

    // The client adopts it: no fetch of its own, the notes Ready on the screen; the
    // Effect resource is the client's.
    await runClient(a, Effect.gen(function*() {
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const { router } = yield* client(a, payload, queue)
      yield* Effect.sleep("10 millis")
      expect(resourcesOf(router)?.notes).toEqual({ _tag: "Loading" })
      yield* Queue.offer(queue, late!)
      yield* Effect.sleep("10 millis")
      expect(resourcesOf(router)?.notes).toEqual({ _tag: "Ready", value: ["note of art-1"] })
      expect(a.fetches.notes).toBe(1)
      // e) A later read is the same entry of the store, with no fetch.
      expect(yield* a.NotesOf.get({ artwork: "art-1" })).toEqual(["note of art-1"])
      expect(a.fetches.notes).toBe(1)
      expect(a.fetches.project).toBe(101)
    }))
  })

  it("b) notes that fail arrive as their typed failure", async () => {
    const a = app()
    a.failNotes()
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    const response = await Effect.runPromise(a.handle(new Request("https://app.test/p/2")).pipe(Effect.provide(a.services)))
    const html = await response.text()
    const payload = payloadIn(html)
    const [late] = lateIn(html)
    expect(late?.entry.result).toEqual({ _tag: "Failure", error: { _tag: "NotesMissing", artwork: "art-2" } })
    await runClient(a, Effect.gen(function*() {
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const { router } = yield* client(a, payload, queue)
      yield* Queue.offer(queue, late!)
      yield* Effect.sleep("10 millis")
      const notes = resourcesOf(router)?.notes
      expect(notes?._tag === "Failed" && notes.error._tag === "LoadFailed" && notes.error.error).toMatchObject({ _tag: "NotesMissing", artwork: "art-2" })
      expect(a.fetches.notes).toBe(1)
    }))
  })

  it("c) a late entry that arrives once the page was left does not touch the new screen", async () => {
    const a = app()
    const response = await Effect.runPromise(a.handle(new Request("https://app.test/p/3")).pipe(Effect.provide(a.services)))
    const body = chunks(response)
    let html = (await body.next())!
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    for (let chunk = await body.next(); chunk !== null; chunk = await body.next()) html += chunk
    const payload = payloadIn(html)
    const [late] = lateIn(html)
    expect(late).toBeDefined()
    await runClient(a, Effect.gen(function*() {
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const { router } = yield* client(a, payload, queue)
      yield* router.navigate("/other")
      const before = router.snapshot().screen
      yield* Queue.offer(queue, late!)
      yield* Effect.sleep("10 millis")
      expect(router.snapshot().screen).toBe(before)
      expect(router.snapshot().screen.routeId).toBe("other")
    }))
  })

  it("d) a response cut before an entry came: the client loads it itself, once the stream ends", async () => {
    const a = app()
    const response = await Effect.runPromise(a.handle(new Request("https://app.test/p/4")).pipe(Effect.provide(a.services)))
    const body = chunks(response)
    const payload = payloadIn((await body.next())!)
    // The notes load on the server (started with the response, not when it is read)...
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(a.fetches.notes).toBe(1)
    // ...and the reader goes away: that load is interrupted, and nothing more is sent.
    await body.cancel()
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    await runClient(a, Effect.gen(function*() {
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const { router } = yield* client(a, payload, queue)
      yield* Effect.sleep("10 millis")
      expect(resourcesOf(router)?.notes).toEqual({ _tag: "Loading" })
      // The stream ends with nothing for it: released, and loaded here.
      yield* Queue.end(queue)
      yield* Effect.sleep("10 millis")
      expect(resourcesOf(router)?.notes).toEqual({ _tag: "Ready", value: ["note of art-4"] })
      expect(a.fetches.notes).toBe(2)
    }))
  })

  it("a late entry of another render is not adopted", async () => {
    const a = app()
    const response = await Effect.runPromise(a.handle(new Request("https://app.test/p/5")).pipe(Effect.provide(a.services)))
    const body = chunks(response)
    // Let go once the page went out: notes here before it would go with it, not late.
    let html = (await body.next())!
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    for (let chunk = await body.next(); chunk !== null; chunk = await body.next()) html += chunk
    const payload = payloadIn(html)
    const [late] = lateIn(html)
    expect(late).toBeDefined()
    await runClient(a, Effect.gen(function*() {
      const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
      const { router } = yield* client(a, payload, queue)
      yield* Queue.offer(queue, { ...late!, render: "another render" })
      yield* Queue.end(queue)
      yield* Effect.sleep("10 millis")
      expect(resourcesOf(router)?.notes).toEqual({ _tag: "Ready", value: ["note of art-5"] })
      expect(a.fetches.notes).toBe(2)
    }))
  })
})
