// @vitest-environment happy-dom
// The session of an app on the web: given to the router's Layer it is followed, left
// beside it the graph asks for it still and cannot run; `start` follows the one it is
// given, and an app with none is anonymous.
import { Effect, Layer, Schema, SubscriptionRef } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Query, Route, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { Dom, start, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { layerMemory } from "../support/defaults"
import * as TemplateRenderer from "../../src/renderer/template"

type InboxRouter = Effect.Success<typeof inboxApp>["app"]["router"]["Identifier"]

const platformAt = (start: string) =>
  Layer.mergeAll(
    Navigation.layerMemory(start),
    Layer.fresh(layerMemory),
    Dom.layer({ document, base: () => new URL(start) }),
    TemplateRenderer.layer,
  )

/** An app whose one screen is the inbox of whoever is signed in, kept for a minute. */
const inboxApp = Effect.gen(function* () {
  const signedIn = yield* SubscriptionRef.make("alice")
  class Inbox extends Query.Service<Inbox>()("test/session-web/Inbox", {
    success: Schema.String,
    staleTime: "1 minute",
  }) {
    static readonly layer = this.toLayer(() => Effect.map(SubscriptionRef.get(signedIn), (user) => `inbox of ${user}`))
  }
  const inbox = Route.define({ id: "inbox", query: () => Route.query(Inbox, {}) })
  const app = WebRouter.define({
    router: routerOf([{ path: "/", route: inbox }]),
    pages: { inbox: { views: { ready: (props) => props.document.createTextNode(props.data) } } },
  })
  const root = document.createElement("main")
  const mounted = WebRouter.layer(app, { root }).pipe(
    Layer.provide(Inbox.layer),
    Layer.provide(platformAt("https://app.test/")),
  )
  return { app, Inbox, signedIn, root, mounted, session: Session.fromRef(signedIn) }
})

const shows = (root: HTMLElement, text: string) => Effect.promise(() => expect.poll(() => root.textContent).toBe(text))

it("the session given to the router's Layer is followed: Bob never sees Alice's inbox", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const w = yield* inboxApp
      yield* Layer.build(w.mounted.pipe(Layer.provide(w.session)))
      yield* shows(w.root, "inbox of alice")
      yield* SubscriptionRef.set(w.signedIn, "bob")
      yield* shows(w.root, "inbox of bob")
    }).pipe(Effect.scoped),
  ))

it("the same session left beside the router's Layer leaves the router asking for one", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const w = yield* inboxApp
      const given = w.mounted.pipe(Layer.provide(w.session))
      const beside = Layer.merge(w.mounted, w.session)
      // Given, nothing is left to provide. Beside, the router still asks for it: the
      // graph does not run until it is given to the router.
      expectTypeOf(given).toExtend<Layer.Layer<InboxRouter, unknown, never>>()
      expectTypeOf(beside).not.toExtend<Layer.Layer<unknown, unknown, never>>()
      expectTypeOf(beside).toExtend<
        Layer.Layer<InboxRouter | Session.SessionIdentity, unknown, Session.SessionIdentity>
      >()
      // @ts-expect-error The router's session is still asked for.
      const run = (): Promise<unknown> => Effect.runPromise(Effect.scoped(Layer.build(beside)))
      expect(run).toBeTypeOf("function")
    }),
  ))

it("`start` follows the session it is given", async () => {
  const w = await Effect.runPromise(inboxApp)
  const root = document.createElement("main")
  const running = await start(w.app, {
    root,
    document,
    navigation: Navigation.layerMemory("https://app.test/"),
    provide: w.Inbox.layer,
    session: w.session,
  })
  await expect.poll(() => root.textContent).toBe("inbox of alice")
  await Effect.runPromise(SubscriptionRef.set(w.signedIn, "bob"))
  await expect.poll(() => root.textContent).toBe("inbox of bob")
  await running.dispose()
})

it("`start` without a session is anonymous: a change the app makes is not followed", async () => {
  const w = await Effect.runPromise(inboxApp)
  const root = document.createElement("main")
  const running = await start(w.app, {
    root,
    document,
    navigation: Navigation.layerMemory("https://app.test/"),
    provide: w.Inbox.layer,
  })
  await expect.poll(() => root.textContent).toBe("inbox of alice")
  // The app said it has no session: what its own ref says is none of the router's.
  await Effect.runPromise(SubscriptionRef.set(w.signedIn, "bob"))
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(root.textContent).toBe("inbox of alice")
  await running.dispose()
})
