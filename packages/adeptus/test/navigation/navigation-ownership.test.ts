import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope, Result } from "effect"
import { expect, it, vi } from "@effect/vitest"
import { Route, Router, Session } from "../../src"
import { Renderer, Store } from "../../src/advanced"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless, type Drawing } from "../support/headless"

const home = Route.define({ id: "home", load: () => Effect.void })
const other = Route.define({ id: "other", load: () => Effect.void })
const run = <A, E>(
  effect: Effect.Effect<A, E, Store.Store | Store.Ports | Session.SessionIdentity | Drawing | Scope.Scope>,
) => effect.pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless)))

it.effect("settles the logical operation when its redirected destination is superseded", () =>
  run(
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>()
      const target = Route.define({
        id: "slow",
        load: () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
      })
      const redirect = Route.define({ id: "redirect", guard: () => Route.redirect("/slow"), load: () => Effect.void })
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/other", route: other },
          { path: "/redirect", route: redirect },
          { path: "/slow", route: target },
        ]),
      }).pipe(Effect.provide(Navigation.layerMemory("https://example.test/")))
      yield* router.firstScreen
      const redirected = yield* Effect.forkChild(Effect.flip(router.navigate("/redirect")))
      yield* Deferred.await(started)
      yield* router.navigate("/other")
      expect(yield* Fiber.join(redirected)).toMatchObject({ _tag: "NavigationAborted", href: "/slow" })
      expect(router.snapshot().screen.href).toBe("/other")
    }),
  ),
)

it.effect("keeps an in-flight decision over a fragment and abandons it on a document exit", () =>
  run(
    Effect.gen(function* () {
      const gates = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      const entered = [yield* Deferred.make<void>(), yield* Deferred.make<void>()]
      let calls = 0
      const slow = Route.define({
        id: "slow",
        search: Schema.Struct({ page: Schema.String }),
        load: () =>
          Effect.suspend(() => {
            const i = calls++
            return Effect.andThen(Deferred.succeed(entered[i]!, undefined), Deferred.await(gates[i]!))
          }),
      })
      const memory = yield* Navigation.makeMemory("https://example.test/")
      const router = yield* Router.make({
        routes: Route.tree([
          { path: "/", route: home },
          { path: "/slow", route: slow },
        ]),
      }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
      yield* router.firstScreen
      const first = yield* Effect.forkChild(router.navigate("/slow?page=first"))
      yield* Deferred.await(entered[0]!)
      yield* router.navigate("#notes")
      expect(memory.entries()).toEqual(["/", "/#notes"])
      expect(router.snapshot().pending?.href).toBe("/slow?page=first")
      yield* Deferred.succeed(gates[0]!, undefined)
      expect(yield* Fiber.join(first)).toEqual({ _tag: "Committed", href: "/slow?page=first" })

      const second = yield* Effect.forkChild(Effect.flip(router.navigate("/slow?page=second")))
      yield* Deferred.await(entered[1]!)
      expect(yield* router.navigate("/document")).toEqual({ _tag: "DocumentLoad", href: "/document" })
      expect(yield* Fiber.join(second)).toMatchObject({ _tag: "NavigationAborted", href: "/slow?page=second" })
      yield* Deferred.succeed(gates[1]!, undefined)
      expect(memory.url().pathname).toBe("/document")
      expect(router.snapshot().screen.href).not.toBe("/slow?page=second")
    }),
  ),
)

it.effect("isolates subscriber defects and propagates a failed DOM commit to navigate", () =>
  run(
    Effect.provide(
      Effect.gen(function* () {
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/other", route: other },
          ]),
        }).pipe(Effect.provide(Navigation.layerMemory("https://example.test/")))
        yield* router.firstScreen
        const bug = new Error("observer failed")
        const stop = router.subscribe((state) => {
          if (state.screen.routeId === "other") throw bug
        })
        let followed = false
        router.subscribe((state) => {
          if (state.screen.routeId === "other") followed = true
        })
        expect((yield* router.navigate("/other"))._tag).toBe("Committed")
        expect(followed).toBe(true)
        stop()
        const renderBug = new Error("DOM commit failed")
        router.subscribeRenderer((state) =>
          state.screen._tag === "Ready" && state.screen.routeId === "home"
            ? Result.fail(renderBug)
            : Result.succeed(undefined),
        )
        const exit = yield* Effect.exit(router.navigate("/"))
        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(renderBug)
        expect(router.snapshot()).toMatchObject({ screen: { _tag: "Failed", href: "/" }, pending: null, origin: null })
      }),
      headless,
    ),
  ),
)

it.effect("propagates an initial renderer defect through firstScreen", () =>
  run(
    Effect.provide(
      Effect.gen(function* () {
        const bug = new Error("initial commit failed")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: home }]) }).pipe(
          Effect.provide(Navigation.layerMemory("https://example.test/")),
          Effect.provideService(Renderer.Renderer, { show: () => Effect.die(bug), prepare: () => Effect.void }),
        )
        const exit = yield* Effect.exit(router.firstScreen)
        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(bug)
      }),
      headless,
    ),
  ),
)

it.effect("notifies dropped before the listener scope finishes closing", () =>
  run(
    Effect.gen(function* () {
      const owner = yield* Scope.make()
      const entered = yield* Deferred.make<void>()
      const memory = yield* Navigation.makeMemory("https://example.test/")
      const drops: string[] = []
      yield* memory.backend
        .listen({
          claims: () => true,
          decide: () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
          dropped: (request) =>
            Effect.sync(() => {
              drops.push(request.url.pathname)
            }),
          acts: () => Effect.succeed(false),
        })
        .pipe(Scope.provide(owner))
      yield* memory.backend.navigate("/pending", Navigation.navigateOptions("auto", Navigation.RouterInfo.make({})))
      yield* Deferred.await(entered)
      yield* Scope.close(owner, Exit.void)
      expect(drops).toEqual(["/pending"])
    }),
  ),
)

it.effect("keeps a newer listener of the memory history when an older one's scope closes", () =>
  run(
    Effect.gen(function* () {
      const older = yield* Scope.make()
      const memory = yield* Navigation.makeMemory("https://example.test/")
      const decided: string[] = []
      const listener = (name: string) => ({
        claims: () => true,
        decide: (request: Navigation.NavigationRequest) =>
          Effect.sync((): Navigation.Decision => {
            decided.push(`${name} ${request.url.pathname}`)
            return { _tag: "Cancel" }
          }),
        dropped: () => Effect.void,
        acts: () => Effect.succeed(false),
      })
      yield* memory.backend.listen(listener("older")).pipe(Scope.provide(older))
      yield* memory.backend.listen(listener("newer"))
      yield* Scope.close(older, Exit.void)
      const started = yield* memory.backend.navigate(
        "/next",
        Navigation.navigateOptions("auto", Navigation.RouterInfo.make({})),
      )
      yield* Effect.ignore(started.committed)
      expect(decided).toEqual(["newer /next"])
    }),
  ),
)

it.effect("completes a public operation when the router scope closes", () =>
  run(
    Effect.provide(
      Effect.gen(function* () {
        const owner = yield* Scope.make()
        const entered = yield* Deferred.make<void>()
        const slow = Route.define({
          id: "slow",
          load: () => Effect.andThen(Deferred.succeed(entered, undefined), Effect.never),
        })
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/slow", route: slow },
          ]),
        }).pipe(Effect.provide(Navigation.layerMemory("https://example.test/")), Scope.provide(owner))
        yield* router.firstScreen
        const pending = yield* Effect.forkChild(Effect.flip(router.navigate("/slow")))
        yield* Deferred.await(entered)
        yield* Scope.close(owner, Exit.void)
        expect(yield* Fiber.join(pending)).toMatchObject({ _tag: "NavigationAborted", href: "/slow" })
        expect(yield* Effect.flip(router.navigate("/slow"))).toMatchObject({ _tag: "NavigationAborted", href: "/slow" })
      }),
      headless,
    ),
  ),
)

it.effect("settles redirects ending at a local fragment", () =>
  run(
    Effect.provide(
      Effect.gen(function* () {
        const redirect = Route.define({
          id: "anchor",
          guard: () => Route.redirect("/#notes"),
          load: () => Effect.void,
        })
        const memory = yield* Navigation.makeMemory("https://example.test/")
        const router = yield* Router.make({
          routes: Route.tree([
            { path: "/", route: home },
            { path: "/anchor", route: redirect },
          ]),
        }).pipe(Effect.provideService(Navigation.Navigation, memory.backend))
        yield* router.firstScreen
        expect(yield* router.navigate("/anchor")).toEqual({ _tag: "Committed", href: "/#notes" })
        expect(memory.entries()).toEqual(["/", "/#notes"])
      }),
      headless,
    ),
  ),
)

it.effect("watches existing history entries immediately and removes their listeners when the scope closes", () =>
  Effect.gen(function* () {
    const entry = Object.assign(new EventTarget(), { key: "entry", id: "id", url: "https://example.test/" })
    const added = vi.spyOn(entry, "addEventListener")
    const removed = vi.spyOn(entry, "removeEventListener")
    const browser = Object.assign(new EventTarget(), { currentEntry: entry, entries: () => [entry] })
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.stubGlobal("window", {
          navigation: browser,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      ),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    )
    yield* Effect.gen(function* () {
      const backend = yield* Navigation.Navigation
      yield* backend.listen({
        claims: () => true,
        decide: () => Effect.never,
        dropped: () => Effect.void,
        acts: () => Effect.succeed(false),
      })
      expect(added).toHaveBeenCalledWith("dispose", expect.any(Function), { once: true })
      browser.dispatchEvent(new Event("currententrychange"))
      browser.dispatchEvent(new Event("currententrychange"))
      expect(added.mock.calls).toHaveLength(1)
      expect(removed).not.toHaveBeenCalled()
    }).pipe(Effect.scoped, Effect.provide(Navigation.layerBrowser("emulated")))
    expect(removed.mock.calls).toEqual([["dispose", added.mock.calls[0]![1]]])
  }),
)
