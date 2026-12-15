// The session is a service the router asks for, as it asks for its history and its
// store. Two routers over one store follow one session together, and a server's
// request renders for the session its own request Layer gives before the caller's.
import { Deferred, Effect, Layer, Option, Schema, Stream, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "vitest"
import { Query, Route, Router, Session } from "../../src"
import { Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import type { AnyRoute, RouterService } from "../../src"
import { ServerRouter } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { WebRouter } from "../../src/web"
import { parseHTML, payloadText } from "../support/html"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { storeLayer, testCache } from "../support/defaults"
import { drawsNothing, headless, type Drawing } from "../support/headless"

/** Who is signed in, and an inbox whose fetches wait on a gate for whoever is named. */
const world = Effect.gen(function* () {
  const signedIn = yield* SubscriptionRef.make("alice")
  const fetches: Array<string> = []
  const gates = new Map<string, Deferred.Deferred<void>>()
  class Inbox extends Query.Service<Inbox>()("test/session-composition/Inbox", {
    success: Schema.String,
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(() =>
      Effect.gen(function* () {
        const user = yield* SubscriptionRef.get(signedIn)
        fetches.push(user)
        yield* Option.match(Option.fromUndefinedOr(gates.get(user)), {
          onNone: () => Effect.void,
          onSome: Deferred.await,
        })
        return `inbox of ${user}`
      }),
    )
  }
  const inbox = Route.define({ id: "inbox", query: () => Route.query(Inbox, {}) })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return {
    signedIn,
    fetches,
    gates,
    Inbox,
    routes: Route.tree([
      { path: "/inbox", route: inbox },
      { path: "/", route: home },
    ]),
  }
})
type World = Effect.Success<typeof world>

const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function* () {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

const shown = (router: RouterService<AnyRoute>) => {
  const screen = router.snapshot().screen
  return screen._tag === "Ready"
    ? screen.data
    : screen._tag === "Failed"
      ? String(JSON.stringify(screen.error))
      : screen._tag
}

/** A router of the app on a history of its own, over the services given. */
const open = (w: World, services: Layer.Layer<Store.Store | Store.Ports | Session.SessionIdentity>) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory("https://app.test/inbox")
    const built = yield* Layer.build(Layer.merge(services, w.Inbox.layer))
    const router = yield* Router.make({ routes: w.routes }).pipe(
      Effect.provide(built),
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* settle(router)
    return router
  })

const run = <A>(body: Effect.Effect<A, unknown, Scope.Scope | KeyValueStore.KeyValueStore | Drawing>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(TestClock.adjust("1 millis"), Effect.yieldNow)))
      return yield* body
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(KeyValueStore.layerMemory, drawsNothing)),
      Effect.provide(TestClock.layer()),
    ),
  )

describe("two routers over one store and one session", () => {
  it("both move to Bob's data when he signs in, with their loads for him in flight", () =>
    run(
      Effect.gen(function* () {
        const w = yield* world
        // One store, one session: built once, given to both. The second router hears
        // of a change later than the first, as a slower subscriber would.
        const store = yield* Layer.build(storeLayer)
        const session = Layer.merge(Session.fromRef(w.signedIn), drawsNothing)
        const late = Layer.succeed(Session.SessionIdentity, {
          current: SubscriptionRef.get(w.signedIn),
          changes: Stream.tap(SubscriptionRef.changes(w.signedIn), () => Effect.sleep("10 millis")),
        })
        const a = yield* open(w, Layer.merge(Layer.succeedContext(store), session))
        const b = yield* open(w, Layer.merge(Layer.succeedContext(store), late))
        expect([shown(a), shown(b)]).toEqual(["inbox of alice", "inbox of alice"])
        // The second found Alice's inbox in the store the first loaded it into.
        expect(w.fetches).toEqual(["alice"])
        // Bob signs in; his inbox is slow to come, so the first router's load for him is
        // still in flight when the second hears of him.
        const slow = yield* Deferred.make<void>()
        w.gates.set("bob", slow)
        yield* SubscriptionRef.set(w.signedIn, "bob")
        yield* Effect.sleep("30 millis")
        yield* Deferred.succeed(slow, undefined)
        yield* settle(a)
        yield* settle(b)
        expect([shown(a), shown(b)]).toEqual(["inbox of bob", "inbox of bob"])
        // One load for both: the store moved to Bob once, and kept what the first loaded.
        expect(w.fetches).toEqual(["alice", "bob"])
      }),
    ))

  it("a store moved to the identity it already has keeps what it holds", () =>
    run(
      Effect.gen(function* () {
        const store = yield* Store.Store
        const inbox = Store.key("inbox", Schema.String)
        yield* store.rotate("alice")
        yield* store.set(inbox, "inbox of alice")
        yield* store.rotate("alice")
        expect(Option.getOrNull(store.peek(inbox.name))?.data).toBe("inbox of alice")
        yield* store.rotate("bob")
        expect(Option.isNone(store.peek(inbox.name))).toBe(true)
      }).pipe(Effect.provide(storeLayer)),
    ))
})

describe("a server's request", () => {
  const page = Route.define({ id: "page", load: () => Effect.succeed("page") })
  const site = WebRouter.define({
    router: routerOf([{ path: "/", route: page }]),
    pages: { page: { views: { ready: ({ document, data }) => document.createTextNode(data) } } },
  })
  const template = "<html><body><main id=view></main></body></html>"
  const identityOf = (response: Response) =>
    Effect.map(
      Effect.promise(() => response.text()),
      (html) => Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html)).identity,
    )

  it("renders for the session its request Layer gives, before the caller's", async () => {
    const handle = served(
      ServerRouter.handler(site, {
        cache: testCache,
        requestLayer: () => Layer.merge(Session.fixed("alice"), drawsNothing),
      }),
      DocumentShell.layerDom({ template: template, parse: parseHTML }),
    )
    const identity = await Effect.runPromise(
      handle(new Request("https://app.test/")).pipe(
        Effect.provide(Layer.merge(Session.fixed("bob"), drawsNothing)),
        Effect.flatMap(identityOf),
      ),
    )
    expect(identity).toBe("alice")
  })

  it("renders for the caller's session when its request Layer gives none", async () => {
    const handle = served(
      ServerRouter.handler(site, { cache: testCache }),
      DocumentShell.layerDom({ template: template, parse: parseHTML }),
    )
    const identity = await Effect.runPromise(
      handle(new Request("https://app.test/")).pipe(
        Effect.provide(Layer.merge(Session.fixed("bob"), drawsNothing)),
        Effect.flatMap(identityOf),
      ),
    )
    expect(identity).toBe("bob")
  })

  it("asks the caller for a session when its request Layer gives none", () => {
    const handle = served(
      ServerRouter.handler(site, { cache: testCache }),
      DocumentShell.layerDom({ template: template, parse: parseHTML }),
    )
    // @ts-expect-error The session is the caller's to give.
    const unsaid: Effect.Effect<Response> = handle(new Request("https://app.test/"))
    const closed: Effect.Effect<Response> = served(
      ServerRouter.handler(site, { cache: testCache, requestLayer: () => headless }),
      DocumentShell.layerDom({ template: template, parse: parseHTML }),
    )(new Request("https://app.test/"))
    expect([unsaid, closed]).toHaveLength(2)
  })
})
