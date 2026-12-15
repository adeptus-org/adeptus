import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Ref,
  Schema,
  SchemaGetter,
  Scope,
  Stream,
  SubscriptionRef,
  Result,
} from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { Journal, Route, Router, Session } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { drawsNothing, headless } from "../support/headless"

const application = Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/"))
const home = Route.define({ id: "home", load: () => Effect.void })

it.each(["act", "submit"] as const)("ends a pending %s and its form state with its identity", (method) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const identity = yield* SubscriptionRef.make("alice")
      const started = yield* Deferred.make<void>()
      const gate = yield* Deferred.make<void>()
      const ended = yield* Deferred.make<void>()
      const invalidated: string[] = []
      const page = Route.define({
        id: "account",
        load: () => SubscriptionRef.get(identity),
        actions: ({ action }) => ({
          save: action({
            run: () =>
              Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(gate)).pipe(
                Effect.onInterrupt(() => Deferred.succeed(ended, undefined)),
              ),
            invalidates: () => {
              invalidated.push("save")
              return []
            },
          }),
        }),
      })
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) }).pipe(
        Effect.provide(Layer.merge(Session.fromRef(identity), drawsNothing)),
      )
      yield* router.firstScreen
      const source = {}
      const form = new FormData()
      form.set("intent", "save")
      form.set("draft", "alice-only")
      const sent = yield* Effect.forkChild(
        method === "act" ? router.act(page, "save", "/", { draft: "alice-only" }) : router.submit("/", form, source),
      )
      yield* Deferred.await(started)
      expect(router.snapshot().actions["/#save"]?.input).toEqual({ draft: "alice-only" })
      yield* SubscriptionRef.set(identity, "bob")
      yield* Stream.runHead(
        router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data === "bob")),
      )
      expect(router.snapshot()).toMatchObject({ actions: {}, runs: [] })
      expect(yield* Deferred.isDone(ended)).toBe(true)
      yield* Deferred.succeed(gate, undefined)
      const exit = yield* Fiber.await(sent)
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(invalidated).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(application)),
  ),
)

it("keeps each unmounted page's services through a concurrent action's asynchronous input decoder", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        class Marker extends Context.Service<Marker, number>()("regression/actions/marker") {}
        const entered = yield* Deferred.make<void>()
        const release = yield* Deferred.make<void>()
        let runs = 0
        const input = Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transformEffect((s) =>
              s === "first"
                ? Effect.andThen(Deferred.succeed(entered, undefined), Effect.as(Deferred.await(release), s))
                : Effect.succeed(s),
            ),
            encode: SchemaGetter.transform((s) => s),
          }),
        )
        const target = Route.define({
          id: "target",
          provides: Layer.effect(
            Marker,
            Effect.sync(() => ++runs),
          ),
          load: () => Effect.void,
          actions: ({ action }) => ({
            read: action({
              input: Schema.Struct({ value: input }),
              run: () =>
                Effect.gen(function* () {
                  return yield* Marker
                }),
            }),
          }),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/target", route: target },
          ]),
        })
        yield* router.firstScreen
        const first = yield* Effect.forkChild(router.act(target, "read", "/target", { value: "first" }))
        yield* Deferred.await(entered)
        const second = yield* router.act(target, "read", "/target", { value: "second" })
        yield* Deferred.succeed(release, undefined)
        expect([yield* Fiber.join(first), second]).toEqual([1, 2])
      }).pipe(Effect.scoped, Effect.provide(application)),
      headless,
    ),
  ))

it("decodes BigInt params on initial navigation and closes the guard's attempt scope after the renderer commits", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const order: string[] = []
        const finalized = yield* Deferred.make<void>()
        const page = Route.define({
          id: "number",
          params: Schema.Struct({ id: Schema.BigIntFromString }),
          guard: () =>
            Effect.gen(function* () {
              yield* Scope.addFinalizerExit(yield* Effect.scope, (exit) =>
                Effect.gen(function* () {
                  order.push(exit._tag)
                  yield* Deferred.succeed(finalized, undefined)
                }),
              )
            }),
          load: ({ params }) =>
            Effect.sync(() => {
              order.push("load")
              return params.id
            }),
        })
        const router = yield* Router.make({ routes: Route.tree([{ path: "/n/:id", route: page }]) })
        router.subscribeRenderer(({ screen }) => {
          if (screen._tag === "Ready") order.push("draw")
          return Result.succeed(undefined)
        })
        yield* router.firstScreen
        yield* Deferred.await(finalized)
        expect(router.snapshot().screen).toMatchObject({ _tag: "Ready", params: { id: 42n }, data: 42n })
        expect(order.indexOf("draw")).toBeGreaterThan(order.indexOf("load"))
        expect(order.indexOf("Success")).toBeGreaterThan(order.indexOf("draw"))
      }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, Navigation.layerMemory("https://app.test/n/42")))),
      headless,
    ),
  ))

it("reports a parent guard refusal and an action redirect as distinct typed failures", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const target = Route.define({
          id: "edit",
          load: () => Effect.void,
          actions: ({ action }) => ({ save: action({ run: () => Effect.die("guard bypassed") }) }),
        })
        const parent = Route.define({
          id: "area",
          load: () => Effect.void,
          guard: ({ url }) =>
            Effect.gen(function* () {
              yield* Effect.when(Route.redirect("/"), Effect.succeed(url.search.length > 0))
              return yield* Effect.fail("denied")
            }),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/area", layout: parent, children: [{ path: "edit", route: target }] },
          ]),
        })
        yield* router.firstScreen
        const refused = yield* Effect.flip(router.act(target, "save", "/area/edit"))
        expect(refused).toMatchObject({ _tag: "ActionGuardFailed", intent: "save", routeId: "area", error: "denied" })
        const redirect = yield* Effect.flip(router.act(target, "save", "/area/edit?redirect"))
        expect(redirect).toMatchObject({ _tag: "ActionRedirected", intent: "save", href: "/" })
      }).pipe(Effect.scoped, Effect.provide(application)),
      headless,
    ),
  ))

it("leaves a later navigation's screen alone when an action's guard redirects after it", () =>
  Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        const late = yield* Ref.make(false)
        const target = Route.define({
          id: "edit",
          load: () => Effect.void,
          guard: () =>
            Effect.gen(function* () {
              if (yield* Ref.get(late)) {
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(resume)
              }
              return yield* Route.redirect("/login")
            }),
          actions: ({ action }) => ({ save: action({ run: () => Effect.die("guard bypassed") }) }),
        })
        const page = (id: string) => Route.define({ id, load: () => Effect.void })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/edit", route: target },
            { path: "/login", route: page("login") },
            { path: "/next", route: page("next") },
          ]),
        })
        yield* router.firstScreen
        // Answered while the screen is still the one it was sent from, the redirect leads.
        expect(yield* Effect.flip(router.act(target, "save", "/edit"))).toMatchObject({ _tag: "ActionRedirected" })
        yield* Effect.sleep("25 millis")
        expect(router.snapshot().screen.href).toBe("/login")

        yield* Ref.set(late, true)
        const result = yield* Effect.forkChild(Effect.flip(router.act(target, "save", "/edit")))
        yield* Deferred.await(started)
        yield* router.navigate("/next")
        expect(router.snapshot().screen.href).toBe("/next")
        yield* Deferred.succeed(resume, undefined)
        expect(yield* Fiber.join(result)).toMatchObject({ _tag: "ActionRedirected", href: "/login" })
        yield* Effect.sleep("25 millis")
        expect(router.snapshot().screen.href).toBe("/next")
      }).pipe(Effect.scoped, Effect.provide(application)),
      headless,
    ),
  ))

it("interrupts an older navigation during Layer acquisition and still rotates after a renderer error", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const identity = yield* SubscriptionRef.make("alice")
      const entered = yield* Deferred.make<void>()
      const ended = yield* Deferred.make<void>()
      const provides = Layer.effectDiscard(
        Effect.gen(function* () {
          yield* Deferred.succeed(entered, undefined)
          return yield* Effect.never.pipe(Effect.onInterrupt(() => Deferred.succeed(ended, undefined)))
        }),
      )
      const account = Route.define({ id: "account", load: () => SubscriptionRef.get(identity) })
      const target = Route.define({ id: "team", provides, load: () => Effect.die("closed scope") })
      const journal = yield* Journal.make()
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: account },
          { path: "/team", route: target },
        ]),
      }).pipe(
        Effect.provide(
          Layer.mergeAll(Session.fromRef(identity), drawsNothing, Layer.succeed(Journal.RouterJournal, journal)),
        ),
      )
      yield* router.firstScreen
      const alice = router.snapshot().screen
      if (alice._tag !== "Ready") throw new Error("expected Alice on screen")
      expect(Option.isSome(router.servicesOf(alice))).toBe(true)
      let failOnce = true
      router.subscribeRenderer(({ screen }) => {
        if (screen._tag === "Loading" && failOnce) {
          failOnce = false
          return Result.fail(new Error("failed to draw the loading state"))
        }
        return Result.succeed(undefined)
      })
      const navigation = yield* Effect.forkChild(Effect.flip(router.navigate("/team")))
      yield* Deferred.await(entered)
      yield* TestClock.adjust("8 millis")
      yield* SubscriptionRef.set(identity, "bob")
      yield* Stream.runHead(
        router.changes.pipe(Stream.filter(({ screen }) => screen._tag === "Ready" && screen.data === "bob")),
      )
      expect(yield* Deferred.isDone(ended)).toBe(true)
      expect(yield* Fiber.join(navigation)).toMatchObject({ _tag: "NavigationAborted" })
      expect(Option.isNone(router.servicesOf(alice))).toBe(true)
      const events = yield* journal.events
      expect(events.filter((event) => event._tag === "ScopeChanged" && event.route === "team")).toMatchObject([
        { action: "opened", millis: 8 },
        { action: "closed" },
      ])
      expect(events.some((event) => event._tag === "GuardEvaluated" && event.route === "team")).toBe(false)
    }).pipe(Effect.scoped, Effect.provide(application), Effect.provide(TestClock.layer())),
  ))
