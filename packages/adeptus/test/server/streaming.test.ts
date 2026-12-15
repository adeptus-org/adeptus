// A first screen streamed from a server: the page at once, its resources that are
// queries after it in the same response, adopted by the client instead of fetched.
import { Deferred, Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import type { Cause, Scope } from "effect"
import { parseHTML, payloadText } from "../support/html"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { LateEntry, ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import type { AnyRoute, RouterService } from "../../src"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, testCache } from "../support/defaults"
import { headless, type Drawing } from "../support/headless"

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
    static readonly layer = this.toLayer(({ id }) =>
      Effect.sync(() => (fetches.project++, { id, artwork: `art-${id}` })),
    )
  }
  class NotesOf extends Query.Service<NotesOf>()("test/stream/NotesOf", {
    args: { artwork: Schema.String },
    success: Schema.Array(Schema.String),
    error: NotesMissing,
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(({ artwork }) =>
      Effect.gen(function* () {
        fetches.notes++
        yield* Deferred.await(gate)
        if (failNotes) return yield* new NotesMissing({ artwork })
        return [`note of ${artwork}`]
      }),
    )
  }
  const project = Route.define({
    id: "project",
    params: Schema.Struct({ id: Schema.String }),
    query: ({ params }) => Route.query(ProjectOf, { id: params.id }),
    resources: ({ data }) => ({
      notes: Route.query(NotesOf, { artwork: data.artwork }),
    }),
  })
  const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
  const routes = [
    { path: "/p/:id", route: project },
    { path: "/other", route: other },
  ] as const
  const app = WebRouter.define({
    router: routerOf(routes),
    pages: {
      project: { views: { ready: (props) => props.document.createTextNode(`project ${props.data.id}`) } },
      other: { views: { ready: (props) => props.document.createTextNode(props.data) } },
    },
  })
  const services = Layer.mergeAll(ProjectOf.layer, NotesOf.layer)
  const handle = served(
    ServerRouter.handler(app, {
      cache: testCache,
      // Held until the body ends: a late resource's fetch outlives the handler's Effect.
      requestLayer: () => services,
    }),
    DocumentShell.layerDom({
      template: `<!doctype html><html><body><main id="view"></main><script type="module" src="/main.js"></script></body></html>`,
      parse: (html) => parseHTML(html),
    }),
  )
  return { fetches, gate, failNotes: () => (failNotes = true), NotesOf, routes, handle, services }
}

/** Reads a response's body chunk by chunk, as the bytes arrive. */
const chunks = (response: Response) => {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  return {
    next: () => reader.read().then((chunk) => (chunk.done ? null : decoder.decode(chunk.value))),
    cancel: () => reader.cancel(),
  }
}
/** What a body still has to send, to its end. */
const restOf = async (body: ReturnType<typeof chunks>): Promise<string> =>
  Option.match(Option.fromNullOr(await body.next()), {
    onNone: () => "",
    onSome: async (chunk) => chunk + (await restOf(body)),
  })
const payloadIn = (html: string) => Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html))
const lateIn = (html: string) =>
  [...html.matchAll(/<script type="application\/json" data-router-late>(.*?)<\/script>/gs)].map((m) =>
    Schema.decodeUnknownSync(Schema.fromJsonString(LateEntry))(m[1]!),
  )

const resourcesOf = (
  router: RouterService<AnyRoute>,
): Readonly<Record<string, { readonly _tag: string; readonly error?: any }>> | null => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready" ? screen.resources : null
}

/** The client: a router hydrated from the payload, its late entries offered by the test. */
const client = (a: ReturnType<typeof app>, payload: ServerPayload, late: Queue.Queue<LateEntry, Cause.Done>) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory(`https://app.test${payload.href}`)
    const router = yield* Router.make({
      routes: Route.tree(a.routes),
      hydrate: {
        identity: payload.identity,
        entries: payload.entries,
        render: payload.render,
        pending: payload.pending,
        late: Stream.fromQueue(late),
      },
    }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
    return { router, memory }
  })

const runClient = <A>(
  a: ReturnType<typeof app>,
  body: Effect.Effect<
    A,
    unknown,
    | Scope.Scope
    | Store.Store
    | Store.Ports
    | Session.SessionIdentity
    | Drawing
    | Layer.Success<ReturnType<typeof app>["services"]>
  >,
) => Effect.runPromise(body.pipe(Effect.scoped, Effect.provide(Layer.mergeAll(layerMemory, headless, a.services))))

describe("streaming a first screen's resources", () => {
  it("a) the page arrives before its notes, the notes follow in the same response, loaded once, on the server", async () => {
    const a = app()
    const response = await Effect.runPromise(Effect.provide(a.handle(new Request("https://app.test/p/1")), headless))
    const body = chunks(response)
    const first = (await body.next())!
    // The page is drawn, its notes pending: nothing waited for them.
    expect(first).toContain("project 1")
    const payload = payloadIn(first)
    expect(payload.pending).toEqual([
      { key: 'query:test/stream/NotesOf:{"artwork":"art-1"}', query: "test/stream/NotesOf" },
    ])
    expect(first).not.toContain("data-router-late")
    await Effect.runPromise(Deferred.succeed(a.gate, undefined))
    const rest = await restOf(body)
    const [late] = lateIn(rest)
    expect(late).toMatchObject({
      render: payload.render,
      entry: { result: { _tag: "Success", value: ["note of art-1"] } },
    })
    expect(rest).toMatch(/<\/body><\/html>$/)
    expect(a.fetches).toEqual({ project: 1, notes: 1 })

    // The client adopts it: no fetch of its own, the notes Ready on the screen; the
    // Effect resource is the client's.
    await runClient(
      a,
      Effect.gen(function* () {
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
      }),
    )
  })

  it("with a client cache that keeps nothing, a late entry is drawn as it came, and not loaded again", async () => {
    const a = app()
    const response = await Effect.runPromise(Effect.provide(a.handle(new Request("https://app.test/p/1")), headless))
    const body = chunks(response)
    const payload = payloadIn((await body.next())!)
    await Effect.runPromise(Deferred.succeed(a.gate, undefined))
    const rest = await restOf(body)
    const [late] = lateIn(rest)
    expect(a.fetches.notes).toBe(1)
    const keepsNothing = Layer.effect(Store.Store, Store.fromPorts).pipe(Layer.provideMerge(Store.none))
    await Effect.runPromise(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
        const { router } = yield* client(a, payload, queue)
        yield* Effect.sleep("10 millis")
        expect(resourcesOf(router)?.notes).toEqual({ _tag: "Loading" })
        yield* Queue.offer(queue, late!)
        yield* Effect.sleep("10 millis")
        expect(resourcesOf(router)?.notes).toEqual({ _tag: "Ready", value: ["note of art-1"] })
        expect(a.fetches.notes).toBe(1)
      }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(keepsNothing, headless, a.services))),
    )
  })

  it("b) notes that fail arrive as their typed failure", async () => {
    const a = app()
    a.failNotes()
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    const response = await Effect.runPromise(Effect.provide(a.handle(new Request("https://app.test/p/2")), headless))
    const html = await response.text()
    const payload = payloadIn(html)
    const [late] = lateIn(html)
    expect(late?.entry.result).toEqual({ _tag: "Failure", error: { _tag: "NotesMissing", artwork: "art-2" } })
    await runClient(
      a,
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
        const { router } = yield* client(a, payload, queue)
        yield* Queue.offer(queue, late!)
        yield* Effect.sleep("10 millis")
        const notes = resourcesOf(router)?.notes
        expect(notes?._tag === "Failed" && notes.error._tag === "LoadFailed" && notes.error.error).toMatchObject({
          _tag: "NotesMissing",
          artwork: "art-2",
        })
        expect(a.fetches.notes).toBe(1)
      }),
    )
  })

  it("c) a late entry that arrives once the page was left does not touch the new screen", async () => {
    const a = app()
    const response = await Effect.runPromise(Effect.provide(a.handle(new Request("https://app.test/p/3")), headless))
    const body = chunks(response)
    let html = (await body.next())!
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    for (let chunk = await body.next(); chunk !== null; chunk = await body.next()) html += chunk
    const payload = payloadIn(html)
    const [late] = lateIn(html)
    expect(late).toBeDefined()
    await runClient(
      a,
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
        const { router } = yield* client(a, payload, queue)
        yield* router.navigate("/other")
        const before = router.snapshot().screen
        yield* Queue.offer(queue, late!)
        yield* Effect.sleep("10 millis")
        expect(router.snapshot().screen).toBe(before)
        expect(router.snapshot().screen.routeId).toBe("other")
      }),
    )
  })

  it("d) a response cut before an entry came: the client loads it itself, once the stream ends", async () => {
    const a = app()
    const response = await Effect.runPromise(Effect.provide(a.handle(new Request("https://app.test/p/4")), headless))
    const body = chunks(response)
    const payload = payloadIn((await body.next())!)
    // The notes load on the server (started with the response, not when it is read)...
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(a.fetches.notes).toBe(1)
    // ...and the reader goes away: that load is interrupted, and nothing more is sent.
    await body.cancel()
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    await runClient(
      a,
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
        const { router } = yield* client(a, payload, queue)
        yield* Effect.sleep("10 millis")
        expect(resourcesOf(router)?.notes).toEqual({ _tag: "Loading" })
        // The stream ends with nothing for it: released, and loaded here.
        yield* Queue.end(queue)
        yield* Effect.sleep("10 millis")
        expect(resourcesOf(router)?.notes).toEqual({ _tag: "Ready", value: ["note of art-4"] })
        expect(a.fetches.notes).toBe(2)
      }),
    )
  })

  it("a late entry of another render is not adopted", async () => {
    const a = app()
    const response = await Effect.runPromise(Effect.provide(a.handle(new Request("https://app.test/p/5")), headless))
    const body = chunks(response)
    // Let go once the page went out: notes here before it would go with it, not late.
    let html = (await body.next())!
    Effect.runSync(Deferred.succeed(a.gate, undefined))
    for (let chunk = await body.next(); chunk !== null; chunk = await body.next()) html += chunk
    const payload = payloadIn(html)
    const [late] = lateIn(html)
    expect(late).toBeDefined()
    await runClient(
      a,
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<LateEntry, Cause.Done>()
        const { router } = yield* client(a, payload, queue)
        yield* Queue.offer(queue, { ...late!, render: "another render" })
        yield* Queue.end(queue)
        yield* Effect.sleep("10 millis")
        expect(resourcesOf(router)?.notes).toEqual({ _tag: "Ready", value: ["note of art-5"] })
        expect(a.fetches.notes).toBe(2)
      }),
    )
  })
})
