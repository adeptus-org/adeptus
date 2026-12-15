import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schema,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect"
import { parseHTML } from "../support/html"
import { expect, it } from "@effect/vitest"
import { Query, Route, Session } from "../../src"
import { Store } from "../../src/advanced"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, memoryCache, testCache } from "../support/defaults"
import { drawsNothing, headless } from "../support/headless"

const template = "<html><body><main id=view></main></body></html>"
const dom = (html: string) => parseHTML(html)
const url = "https://ssr.test/"

class Headline extends Query.Service<Headline>()("ssr-lifetime/Headline", { success: Schema.String }) {}
class Detail extends Query.Service<Detail>()("ssr-lifetime/Detail", { success: Schema.String }) {}

const page = Route.define({
  id: "home",
  query: () => Route.query(Headline, {}),
  resources: () => ({ detail: Route.query(Detail, {}) }),
})
const app = WebRouter.define({
  router: routerOf([{ path: "/", route: page }]),
  pages: { home: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
})
const shell = DocumentShell.layerDom({ template, parse: dom })

it("aborting before headers interrupts the first query and closes the request scope", async () => {
  const began = Promise.withResolvers<AbortSignal>()
  const closed = Promise.withResolvers<void>()
  const controller = new AbortController()
  const handle = served(
    ServerRouter.handler(app, {
      cache: testCache,
      requestLayer: () =>
        Layer.mergeAll(
          Headline.toLayer(
            Effect.acquireRelease(
              Effect.succeed((_: {}, { signal }: Query.Fetch) =>
                Effect.andThen(
                  Effect.sync(() => began.resolve(signal)),
                  Effect.never,
                ),
              ),
              () => Effect.sync(() => closed.resolve()),
            ),
          ),
          Detail.toLayer(() => Effect.succeed("detail")),
        ),
    }),
    shell,
  )
  const finished = Effect.runPromiseExit(
    Effect.provide(handle(new Request(url, { signal: controller.signal })), headless),
  )
  const signal = await began.promise
  controller.abort()
  const exit = await finished
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
  expect(signal.aborted).toBe(true)
  await closed.promise
})

it.each(["abort without pulling", "cancel the reader"] as const)(
  "%s interrupts a late query's own fetch signal and releases its request layer",
  async (stop) => {
    const began = Promise.withResolvers<AbortSignal>()
    const closed = Promise.withResolvers<Exit.Exit<unknown, unknown>>()
    let released = false
    const controller = new AbortController()
    const handle = served(
      ServerRouter.handler(app, {
        cache: testCache,
        requestLayer: () =>
          Layer.mergeAll(
            Headline.toLayer(() => Effect.succeed("headline")),
            Detail.toLayer(
              Effect.acquireRelease(
                Effect.succeed((_: {}, { signal }: Query.Fetch) =>
                  Effect.andThen(
                    Effect.sync(() => began.resolve(signal)),
                    Effect.never,
                  ),
                ),
                (_, exit) =>
                  Effect.sync(() => {
                    released = true
                    closed.resolve(exit)
                  }),
              ),
            ),
          ),
      }),
      shell,
    )
    const response = await Effect.runPromise(
      Effect.provide(handle(new Request(url, { signal: controller.signal })), headless),
    )
    const signal = await began.promise
    expect(released).toBe(false)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    if (stop === "cancel the reader") {
      const reader = response.body!.getReader()
      await reader.read()
      await reader.cancel()
    } else controller.abort()
    const exit = await closed.promise
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
    expect(signal.aborted).toBe(true)
  },
)

it.effect("keeps the request layer alive until a late query finishes and the body drains", () =>
  Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    let closed = false
    const handle = served(
      ServerRouter.handler(app, {
        cache: testCache,
        headers: () => ({ "cache-control": "public, max-age=10" }),
        requestLayer: () =>
          Layer.mergeAll(
            Headline.toLayer(() => Effect.succeed("headline")),
            Detail.toLayer(
              Effect.acquireRelease(
                Effect.succeed(() => Effect.map(Deferred.await(gate), () => (closed ? "expired" : "available"))),
                () =>
                  Effect.sync(() => {
                    closed = true
                  }),
              ),
            ),
          ),
      }),
      shell,
    )
    const response = yield* Effect.provide(handle(new Request(url)), headless)
    // Its late entry's response is not known as the headers go: kept by nobody.
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(closed).toBe(false)
    yield* Deferred.succeed(gate, undefined)
    expect(yield* Effect.promise(() => response.text())).toContain('"value":"available"')
    expect(closed).toBe(true)
  }),
)

it.effect(
  "keeps a request's service alive for a defined query's late resource until it finishes and the body drains",
  () =>
    Effect.gen(function* () {
      class Connection extends Context.Service<Connection, { open: boolean }>()("ssr-lifetime/Connection") {}
      const gate = yield* Deferred.make<void>()
      let closed = false
      const Late = Query.define("ssr-lifetime/Late", {
        success: Schema.String,
        // Read where it is read: the request's own connection.
        fetch: () =>
          Effect.flatMap(Connection, (connection) =>
            Effect.map(Deferred.await(gate), () => (connection.open ? "available" : "expired")),
          ),
      })
      const Head = Query.define("ssr-lifetime/Head", {
        success: Schema.String,
        fetch: () => Effect.succeed("headline"),
      })
      const page = Route.define({
        id: "late",
        query: () => Route.query(Head, {}),
        resources: () => ({ late: Route.query(Late, {}) }),
      })
      const lateApp = WebRouter.define({
        router: routerOf([{ path: "/", route: page }]),
        pages: { late: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
      })
      const handle = served(
        ServerRouter.handler(lateApp, {
          cache: testCache,
          requestLayer: () =>
            Layer.effect(
              Connection,
              Effect.acquireRelease(
                Effect.sync((): { open: boolean } => ({ open: true })),
                (connection) =>
                  Effect.sync(() => {
                    connection.open = false
                    closed = true
                  }),
              ),
            ),
        }),
        shell,
      )
      const response = yield* Effect.provide(handle(new Request(url)), headless)
      expect(closed).toBe(false)
      yield* Deferred.succeed(gate, undefined)
      expect(yield* Effect.promise(() => response.text())).toContain('"value":"available"')
      expect(closed).toBe(true)
    }),
)

it.each(["abort the request", "cancel the reader"] as const)(
  "%s: a defined query's late resource ends, cleanup included, before the request's service is released",
  async (stop) => {
    class Connection extends Context.Service<Connection, { open: boolean }>()("ssr-lifetime/CancelledConnection") {}
    const events: Array<string> = []
    const started = Promise.withResolvers<void>()
    const finalized = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const Head = Query.define("ssr-lifetime/CancelledHead", {
      success: Schema.String,
      fetch: () => Effect.succeed("headline"),
    })
    const Late = Query.define("ssr-lifetime/CancelledLate", {
      success: Schema.String,
      fetch: () =>
        Effect.flatMap(Connection, (connection) =>
          Effect.ensuring(
            Effect.andThen(
              Effect.sync(() => {
                events.push(`start open=${connection.open}`)
                started.resolve()
              }),
              Effect.never,
            ),
            Effect.sync(() => {
              events.push(`cleanup open=${connection.open}`)
              finalized.resolve()
            }),
          ),
        ),
    })
    const page = Route.define({
      id: "cancelled",
      query: () => Route.query(Head, {}),
      resources: () => ({ late: Route.query(Late, {}) }),
    })
    const cancelled = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { cancelled: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    })
    const handle = served(
      ServerRouter.handler(cancelled, {
        cache: testCache,
        requestLayer: () =>
          Layer.effect(
            Connection,
            Effect.acquireRelease(
              Effect.sync((): { open: boolean } => ({ open: true })),
              (connection) =>
                Effect.sync(() => {
                  connection.open = false
                  events.push("release")
                  released.resolve()
                }),
            ),
          ),
      }),
      shell,
    )
    const controller = new AbortController()
    const response = await Effect.runPromise(
      Effect.provide(handle(new Request(url, { signal: controller.signal })), headless),
    )
    await started.promise
    if (stop === "abort the request") controller.abort()
    else {
      const reader = response.body!.getReader()
      await reader.read()
      await reader.cancel()
    }
    await Promise.all([finalized.promise, released.promise])
    expect(events).toEqual(["start open=true", "cleanup open=true", "release"])
  },
)

it.effect("lets a requestLayer finalizer read a query, with the request's store still there, and answers", () =>
  Effect.gen(function* () {
    class Held extends Context.Service<Held, {}>()("ssr-lifetime/Held") {}
    const events: Array<string> = []
    const Head = Query.define("ssr-lifetime/ClosingHead", {
      success: Schema.String,
      fetch: () => Effect.succeed("headline"),
    })
    const Closing = Query.define("ssr-lifetime/Closing", {
      success: Schema.String,
      fetch: () => Effect.sync(() => (events.push("fetch"), "ok")),
    })
    const page = Route.define({ id: "closing", query: () => Route.query(Head, {}) })
    const closing = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { closing: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    })
    const handle = served(
      ServerRouter.handler(closing, {
        cache: testCache,
        requestLayer: () =>
          Layer.effect(
            Held,
            Effect.acquireRelease(Effect.succeed({}), () =>
              Effect.gen(function* () {
                events.push("release")
                events.push(`read ${yield* Closing.get({}).pipe(Effect.orDie)}`)
              }),
            ),
          ),
      }),
      shell,
    )
    const response = yield* Effect.provide(handle(new Request(url)), headless)
    expect(response.status).toBe(200)
    yield* Effect.promise(() => response.text())
    expect(events).toEqual(["release", "fetch", "read ok"])
  }),
)

it.each(["abort the request", "cancel the reader"] as const)(
  "%s: a fetch cleans up before its page Layer releases the connection",
  async (stop) => {
    class Connection extends Context.Service<Connection, { open: boolean }>()("ssr-lifetime/PageConnection") {}
    const events: Array<string> = []
    const started = Promise.withResolvers<void>()
    const finalized = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const Head = Query.define("ssr-lifetime/PageHead", {
      success: Schema.String,
      fetch: () => Effect.succeed("headline"),
    })
    const Late = Query.define("ssr-lifetime/PageLate", {
      success: Schema.String,
      fetch: () =>
        Effect.flatMap(Connection, (connection) =>
          Effect.ensuring(
            Effect.andThen(
              Effect.sync(() => {
                events.push(`start open=${connection.open}`)
                started.resolve()
              }),
              Effect.never,
            ),
            Effect.sync(() => {
              events.push(`cleanup open=${connection.open}`)
              finalized.resolve()
            }),
          ),
        ),
    })
    const page = Route.define({
      id: "scoped-late",
      provides: Layer.effect(
        Connection,
        Effect.acquireRelease(
          Effect.sync((): { open: boolean } => ({ open: true })),
          (connection) =>
            Effect.sync(() => {
              connection.open = false
              events.push("release")
              released.resolve()
            }),
        ),
      ),
      query: () => Route.query(Head, {}),
      resources: () => ({ late: Route.query(Late, {}) }),
    })
    const scopedApp = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { "scoped-late": { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    })
    const handle = served(ServerRouter.handler(scopedApp, { cache: testCache }), shell)
    const controller = new AbortController()
    const response = await Effect.runPromise(
      Effect.provide(handle(new Request(url, { signal: controller.signal })), headless),
    )
    await started.promise
    if (stop === "abort the request") controller.abort()
    else {
      const reader = response.body!.getReader()
      await reader.read()
      await reader.cancel()
    }
    await Promise.all([finalized.promise, released.promise])
    expect(events).toEqual(["start open=true", "cleanup open=true", "release"])
  },
)

it("keeps the request's service through the cleanup of a load another load of its key replaced", async () => {
  class Connection extends Context.Service<Connection, { open: boolean }>()("ssr-lifetime/ReplacedConnection") {}
  const trace: Array<string> = []
  const started = Promise.withResolvers<void>()
  const reloaded = Promise.withResolvers<void>()
  const cleaning = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const cleaned = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  let fetches = 0
  const Head = Query.define("ssr-lifetime/ReplacedHead", {
    success: Schema.String,
    staleTime: 0,
    fetch: () =>
      Effect.flatMap(Connection, (connection) => {
        fetches += 1
        if (fetches === 1) return Effect.succeed("first")
        if (fetches > 2) return Effect.sync(() => (reloaded.resolve(), "fresh"))
        started.resolve()
        // The second load hangs: the third replaces it, and its cleanup still runs.
        return Effect.ensuring(
          Effect.never,
          Effect.gen(function* () {
            cleaning.resolve()
            yield* Effect.promise(() => resume.promise)
            trace.push(`replaced cleanup open=${connection.open}`)
            cleaned.resolve()
          }),
        )
      }),
  })
  const late = Promise.withResolvers<string>()
  const Pending = Query.define("ssr-lifetime/ReplacedPending", {
    success: Schema.String,
    fetch: () => Effect.promise(() => late.promise),
  })
  const page = Route.define({
    id: "replaced",
    query: () => Route.query(Head, {}),
    resources: () => ({ pending: Route.query(Pending, {}) }),
  })
  const replacedApp = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: { replaced: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  let refresh: Effect.Effect<void, unknown> = Effect.void
  const handle = served(
    ServerRouter.handler(replacedApp, {
      cache: testCache,
      requestLayer: () =>
        Layer.effect(
          Connection,
          Effect.gen(function* () {
            // What makes the visible query old from within the request, as an action would.
            const services = yield* Effect.context<Store.Ports>()
            refresh = Effect.provide(Head.invalidate({}), services)
            return yield* Effect.acquireRelease(
              Effect.sync((): { open: boolean } => ({ open: true })),
              (connection) =>
                Effect.sync(() => {
                  connection.open = false
                  trace.push("release")
                  released.resolve()
                }),
            )
          }),
        ),
    }),
    shell,
  )
  const response = await Effect.runPromise(Effect.provide(handle(new Request(url)), headless))
  const reader = response.body!.getReader()
  await reader.read()
  await Effect.runPromise(refresh)
  await started.promise
  await Effect.runPromise(refresh)
  await reloaded.promise
  await cleaning.promise
  // The body ends while the replaced load is still cleaning up.
  late.resolve("done")
  const drained = (async () => {
    while (!(await reader.read()).done) {
      /* drain */
    }
  })()
  await new Promise((resolve) => setTimeout(resolve, 50))
  resume.resolve()
  await Promise.all([cleaned.promise, released.promise, drained])
  expect(trace).toEqual(["replaced cleanup open=true", "release"])
})

it("stops the render's router when the request closes: a key made old in a finalizer is not loaded again over released services", async () => {
  class Connection extends Context.Service<Connection, { open: boolean }>()("ssr-lifetime/ClosingConnection") {}
  const events: Array<string> = []
  const pendingStarted = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  let fetches = 0
  const Head = Query.define("ssr-lifetime/ClosingScreen", {
    success: Schema.String,
    staleTime: 0,
    fetch: () =>
      Effect.flatMap(Connection, (connection) =>
        Effect.sync(() => (events.push(`head ${++fetches} open=${connection.open}`), "head")),
      ),
  })
  const Pending = Query.define("ssr-lifetime/ClosingPending", {
    success: Schema.String,
    fetch: () =>
      Effect.andThen(
        Effect.sync(() => pendingStarted.resolve()),
        Effect.ensuring(
          Effect.never,
          Effect.gen(function* () {
            // A finalizer makes the visible query old: no router is there to load it again.
            yield* Effect.orDie(Head.invalidate({}))
            yield* Effect.yieldNow
          }),
        ),
      ),
  })
  const page = Route.define({
    id: "closing-screen",
    query: () => Route.query(Head, {}),
    resources: () => ({ pending: Route.query(Pending, {}) }),
  })
  const closingApp = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: { "closing-screen": { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  const handle = served(
    ServerRouter.handler(closingApp, {
      cache: testCache,
      requestLayer: () =>
        Layer.effect(
          Connection,
          Effect.acquireRelease(
            Effect.sync((): { open: boolean } => ({ open: true })),
            (connection) =>
              Effect.sync(() => {
                connection.open = false
                events.push("release")
                released.resolve()
              }),
          ),
        ),
    }),
    shell,
  )
  const response = await Effect.runPromise(Effect.provide(handle(new Request(url)), headless))
  const reader = response.body!.getReader()
  await reader.read()
  await pendingStarted.promise
  await reader.cancel()
  await released.promise
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(events).toEqual(["head 1 open=true", "release"])
})

it("closes a request once: a second signal waits, and a requestLayer finalizer's query still answers", async () => {
  class Held extends Context.Service<Held, {}>()("ssr-lifetime/HeldTwice") {}
  const started = Promise.withResolvers<void>()
  const allow = Promise.withResolvers<string>()
  const ended = Promise.withResolvers<string>()
  const Head = Query.define("ssr-lifetime/TwiceHead", { success: Schema.String, fetch: () => Effect.succeed("first") })
  const Pending = Query.define("ssr-lifetime/TwicePending", { success: Schema.String, fetch: () => Effect.never })
  const Closing = Query.define("ssr-lifetime/TwiceClosing", {
    success: Schema.String,
    fetch: () =>
      Effect.andThen(
        Effect.sync(() => started.resolve()),
        Effect.promise(() => allow.promise),
      ),
  })
  const page = Route.define({
    id: "twice",
    query: () => Route.query(Head, {}),
    resources: () => ({ pending: Route.query(Pending, {}) }),
  })
  const twiceApp = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: { twice: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  const handle = served(
    ServerRouter.handler(twiceApp, {
      cache: testCache,
      // The backstop closes the request first: nobody reads the body.
      streamTimeout: "50 millis",
      requestLayer: () =>
        Layer.effect(
          Held,
          Effect.acquireRelease(Effect.succeed({}), () =>
            Effect.flatMap(Effect.exit(Closing.get({})), (exit) => Effect.sync(() => ended.resolve(exit._tag))),
          ),
        ),
    }),
    shell,
  )
  const response = await Effect.runPromise(Effect.provide(handle(new Request(url)), headless))
  await started.promise
  // The second signal, while the first close waits for the finalizer's query.
  const cancelled = response.body!.cancel()
  await new Promise((resolve) => setTimeout(resolve, 30))
  allow.resolve("ok")
  expect(await ended.promise).toBe("Success")
  await cancelled
})

it("ends a load a fetch's cleanup starts as the request closes, rather than waiting for it", async () => {
  class Connection extends Context.Service<Connection, { open: boolean }>()("ssr-lifetime/NestedConnection") {}
  const events: Array<string> = []
  const started = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  const Inner = Query.define("ssr-lifetime/NestedInner", {
    success: Schema.String,
    // Ends only when interrupted.
    fetch: () =>
      Effect.flatMap(Connection, (connection) =>
        Effect.andThen(
          Effect.sync(() => events.push(`inner open=${connection.open}`)),
          Effect.never,
        ),
      ),
  })
  const Outer = Query.define("ssr-lifetime/NestedOuter", {
    success: Schema.String,
    fetch: () =>
      Effect.ensuring(
        Effect.andThen(
          Effect.sync(() => started.resolve()),
          Effect.never,
        ),
        Effect.andThen(
          Effect.exit(Inner.get({})),
          Effect.sync(() => events.push("outer cleanup ended")),
        ),
      ),
  })
  const page = Route.define({ id: "nested", query: () => Route.query(Outer, {}) })
  const nestedApp = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: { nested: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  const handle = served(
    ServerRouter.handler(nestedApp, {
      cache: testCache,
      requestLayer: () =>
        Layer.effect(
          Connection,
          Effect.acquireRelease(
            Effect.sync((): { open: boolean } => ({ open: true })),
            (connection) =>
              Effect.sync(() => {
                connection.open = false
                events.push("release")
                released.resolve()
              }),
          ),
        ),
    }),
    shell,
  )
  const controller = new AbortController()
  const handled = Effect.runPromiseExit(
    Effect.provide(handle(new Request(url, { signal: controller.signal })), headless),
  )
  await started.promise
  controller.abort()
  await released.promise
  await handled
  expect(events).toEqual(["inner open=true", "outer cleanup ended", "release"])
})

it.each(["request", "handler"] as const)(
  "interrupting the %s before headers releases the load a guard waits for",
  async (owner) => {
    const log: Array<string> = []
    const started = Promise.withResolvers<void>()
    const Policy = Query.define("ssr-lifetime/GuardPolicy", {
      success: Schema.String,
      fetch: () =>
        Effect.andThen(
          Effect.sync(() => started.resolve()),
          Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => log.push("policy interrupted")))),
        ),
    })
    const Head = Query.define("ssr-lifetime/GuardPolicyHead", {
      success: Schema.String,
      fetch: () => Effect.succeed("ok"),
    })
    const page = Route.define({
      id: "policed",
      guard: () => Effect.asVoid(Effect.orDie(Policy.get({}))),
      query: () => Route.query(Head, {}),
    })
    const policedApp = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { policed: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    })
    const handle = served(
      ServerRouter.handler(policedApp, {
        cache: testCache,
        requestLayer: () =>
          Layer.effectDiscard(
            Effect.acquireRelease(Effect.void, () => Effect.sync(() => log.push("request released"))),
          ),
      }),
      shell,
    )
    const controller = new AbortController()
    const handled = Effect.runFork(Effect.provide(handle(new Request(url, { signal: controller.signal })), headless))
    await started.promise
    if (owner === "request") controller.abort()
    else await Effect.runPromise(Fiber.interrupt(handled))
    const exit = await Effect.runPromise(Fiber.await(handled))
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
    expect(controller.signal.aborted).toBe(owner === "request")
    expect(log).toEqual(["policy interrupted", "request released"])
  },
)

it("releases the request when the caller is interrupted while constructing the response headers", async () => {
  const caller = new AbortController()
  const request = new Request(url)
  let releases = 0
  const handle = served(
    ServerRouter.handler(app, {
      cache: testCache,
      headers: () => {
        caller.abort()
        return {}
      },
      requestLayer: () =>
        Layer.mergeAll(
          Headline.toLayer(() => Effect.succeed("headline")),
          Detail.toLayer(
            Effect.acquireRelease(
              Effect.succeed(() => Effect.never),
              () =>
                Effect.sync(() => {
                  releases++
                }),
            ),
          ),
        ),
    }),
    shell,
  )
  const exit = await Effect.runPromiseExit(Effect.provide(handle(request), headless), { signal: caller.signal })
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
  expect(request.signal.aborted).toBe(false)
  expect(releases).toBe(1)
})

it.each(["abort the request", "cancel the reader"] as const)(
  "%s while a session change has a guard wait on a load: the close ends that load, and the request is released",
  async (stop) => {
    class Held extends Context.Service<Held, {}>()("ssr-lifetime/HeldBySession") {}
    const events: Array<string> = []
    const entered = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    const identity = Effect.runSync(SubscriptionRef.make("alice"))
    const Policy = Query.define("ssr-lifetime/SessionPolicy", {
      success: Schema.String,
      fetch: () =>
        Effect.andThen(
          Effect.sync(() => entered.resolve()),
          Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => events.push("policy interrupted")))),
        ),
    })
    const Head = Query.define("ssr-lifetime/SessionHead", {
      success: Schema.String,
      fetch: () => Effect.succeed("first"),
    })
    const Pending = Query.define("ssr-lifetime/SessionPending", { success: Schema.String, fetch: () => Effect.never })
    let passes = 0
    const page = Route.define({
      id: "session-guarded",
      // Run again by the session's change: the second time, it waits on a load.
      guard: () =>
        Effect.gen(function* () {
          passes += 1
          yield* Effect.when(Effect.orDie(Policy.get({})), Effect.succeed(passes > 1))
        }),
      query: () => Route.query(Head, {}),
      resources: () => ({ late: Route.query(Pending, {}) }),
    })
    const sessionApp = WebRouter.define({
      router: routerOf([{ path: "/", route: page }]),
      pages: { "session-guarded": { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
    })
    const handle = served(
      ServerRouter.handler(sessionApp, {
        cache: testCache,
        requestLayer: () =>
          Layer.mergeAll(
            Session.fromRef(identity),
            drawsNothing,
            Layer.effect(
              Held,
              Effect.acquireRelease(Effect.succeed({}), () =>
                Effect.sync(() => {
                  events.push("request released")
                  released.resolve()
                }),
              ),
            ),
          ),
      }),
      shell,
    )
    const controller = new AbortController()
    const response = await Effect.runPromise(handle(new Request(url, { signal: controller.signal })))
    const reader = response.body!.getReader()
    await Effect.runPromise(SubscriptionRef.set(identity, "bob"))
    await entered.promise
    const stops = {
      "abort the request": () => Promise.resolve(controller.abort()),
      "cancel the reader": () => reader.cancel(),
    }
    const ended = stops[stop]()
    await released.promise
    await ended
    expect(events).toEqual(["policy interrupted", "request released"])
  },
)

it.effect(
  "releases the requestLayer's services even when stopping the render's router fails, and says how the close ended",
  () =>
    Effect.gen(function* () {
      const events: Array<string> = []
      const Head = Query.define("ssr-lifetime/FailingHead", {
        success: Schema.String,
        fetch: () => Effect.succeed("page"),
      })
      const page = Route.define({ id: "failing-observer", query: () => Route.query(Head, {}) })
      const failingApp = WebRouter.define({
        router: routerOf([{ path: "/", route: page }]),
        pages: { "failing-observer": { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
      })
      const observed = new WeakSet<Scope.Scope>()
      // The session's identity, read where the router follows it: its scope's finalizer fails.
      const current = Effect.gen(function* () {
        const scope = yield* Effect.serviceOption(Scope.Scope)
        if (Option.isSome(scope) && !observed.has(scope.value)) {
          observed.add(scope.value)
          yield* Scope.addFinalizer(scope.value, Effect.die(new Error("the observer could not stop")))
        }
        return ""
      })
      const handle = served(
        ServerRouter.handler(failingApp, {
          cache: testCache,
          requestLayer: () =>
            Layer.merge(
              Layer.effect(
                Session.SessionIdentity,
                Effect.acquireRelease(Effect.succeed({ current, changes: Stream.empty }), () =>
                  Effect.sync(() => {
                    events.push("request service released")
                  }),
                ),
              ),
              drawsNothing,
            ),
        }),
        shell,
      )
      const exit = yield* Effect.exit(handle(new Request(url)))
      expect(Exit.isSuccess(exit)).toBe(true)
      expect(events).toEqual(["request service released"])
    }),
)

it.effect.each(["cold", "stale"])(
  "runs each guard once for a %s streamed resource, including late revalidation",
  (cached) =>
    Effect.gen(function* () {
      let guards = 0
      const home = Route.define({
        id: "guarded",
        guard: () =>
          Effect.sync(() => {
            guards++
          }),
        provides: Layer.effect(
          Detail,
          Effect.gen(function* () {
            const request = yield* Effect.fromOption(yield* ServerRouter.CurrentRequest)
            const header = yield* Effect.fromOption(Option.fromNullOr(request.headers.get("x-request")))
            return () => Effect.succeed(header)
          }),
        ),
        query: () => Route.query(Headline, {}),
        resources: () => ({ detail: Route.query(Detail, {}) }),
      })
      const handle = served(
        ServerRouter.handler(
          WebRouter.define({
            router: routerOf([{ path: "/", route: home }]),
            pages: { guarded: { views: { ready: ({ data, document }) => document.createTextNode(data) } } },
          }),
          {
            cache: testCache,
            requestLayer: () =>
              Layer.merge(
                Headline.toLayer(() => Effect.succeed("headline")),
                Layer.effectDiscard(
                  Effect.gen(function* () {
                    if (cached === "stale") {
                      const store = yield* Store.Store
                      yield* store.adopt(Detail.keyOf({})!, "old detail", {
                        lifetime: { freshFor: 0, usableFor: null },
                      })
                    }
                  }),
                ),
              ),
          },
        ),
        shell,
      )
      const response = yield* Effect.provide(
        handle(new Request(url, { headers: { "x-request": "from request" } })),
        headless,
      )
      const body = yield* Effect.promise(() => response.text())
      expect(body).toContain('"value":"from request"')
      expect(body).not.toContain('"value":"old detail"')
      expect(guards).toBe(1)
    }),
)

it.effect("allocates isolated stores when the ambient runtime has memoized that same layer", () =>
  Effect.gen(function* () {
    const seen: Array<Store.StoreShape> = []
    const home = Route.define({
      id: "isolated",
      guard: () =>
        Effect.map(Store.Store, (store) => {
          seen.push(store)
        }),
      load: () => Effect.succeed("client only"),
    })
    const handle = served(
      ServerRouter.handler(
        WebRouter.define({
          router: routerOf([{ path: "/", route: home }]),
          pages: { isolated: { views: { ready: ({ document }) => document.createElement("p") } } },
        }),
        { cache: testCache },
      ),
      shell,
    )
    yield* Effect.gen(function* () {
      const ambient = yield* Store.Store
      const responses = yield* Effect.all([handle(new Request(url)), handle(new Request(url))], { concurrency: 2 })
      expect(responses.map((response) => response.headers.get("cache-control"))).toEqual([
        "private, no-store",
        "private, no-store",
      ])
      expect(seen).toHaveLength(2)
      expect(new Set([ambient, ...seen]).size).toBe(3)
    }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))
  }),
)

it.effect("renders an initial URL with a BigInt parameter and ships the query value", () =>
  Effect.gen(function* () {
    class Count extends Query.Service<Count>()("ssr-lifetime/Count", {
      args: { count: Schema.BigIntFromString },
      success: Schema.String,
    }) {}
    const route = Route.define({
      id: "count",
      params: Schema.Struct({ count: Schema.BigIntFromString }),
      query: ({ params }) => Route.query(Count, params),
    })
    const handle = served(
      ServerRouter.handler(
        WebRouter.define({
          router: routerOf([{ path: "/count/:count", route: route }]),
          pages: { count: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
        }),
        { cache: memoryCache, requestLayer: () => Count.toLayer(({ count }) => Effect.succeed("Count " + count)) },
      ),
      shell,
    )
    const response = yield* Effect.provide(handle(new Request(url + "count/42")), headless)
    const { document } = parseHTML(yield* Effect.promise(() => response.text()))
    expect(response.status).toBe(200)
    expect(document.querySelector("#view")?.textContent).toBe("Count 42")
    expect(JSON.parse(document.querySelector("#router-state")!.textContent!)).toMatchObject({
      screen: "Ready",
      rendered: true,
      entries: [{ result: { _tag: "Success", value: "Count 42" } }],
    })
  }),
)

it.effect("keeps the page Layer's scope open for the streamed request", () =>
  Effect.gen(function* () {
    const unblock = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    let live = false
    const scoped = Route.define({
      id: "scoped",
      provides: Layer.effectDiscard(
        Effect.acquireRelease(
          Effect.sync(() => {
            live = true
          }),
          () =>
            Effect.sync(() => {
              live = false
            }),
        ),
      ),
      query: () => Route.query(Headline, {}),
      resources: () => ({ detail: Route.query(Detail, {}) }),
    })
    const handle = served(
      ServerRouter.handler(
        WebRouter.define({
          router: routerOf([{ path: "/", route: scoped }]),
          pages: { scoped: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
        }),
        {
          cache: testCache,
          requestLayer: () =>
            Layer.merge(
              Headline.toLayer(() => Effect.succeed("headline")),
              Detail.toLayer(() =>
                Effect.promise(async () => {
                  started.resolve()
                  await unblock.promise
                  return live ? "active-branch" : "closed-branch"
                }),
              ),
            ),
        },
      ),
      shell,
    )
    const response = yield* Effect.provide(handle(new Request(url)), headless)
    yield* Effect.promise(() => started.promise)
    expect(live).toBe(true)
    unblock.resolve()
    expect(yield* Effect.promise(() => response.text())).toContain('"value":"active-branch"')
    expect(live).toBe(false)
  }),
)
