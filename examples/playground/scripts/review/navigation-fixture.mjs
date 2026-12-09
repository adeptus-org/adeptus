import { Context, Deferred, Effect, Layer } from "effect"
import { Route, Router, Session } from "effect-router"
import { Navigation, Store } from "effect-router/advanced"
import * as Cache from "effect-router/cache"

const mode = new URL(location.href).searchParams.get("mode")
Effect.runFork(Effect.gen(function*() {
  const release = yield* Deferred.make()
  const probe = { guarded: 0, requests: 0 }
  const home = Route.define({ id: "home", load: () => Effect.void })
  const target = Route.define({
    id: "target",
    guards: [Route.guard(Effect.sync(() => { probe.guarded++ }).pipe(Effect.andThen(Deferred.await(release)), Effect.as(Context.empty())))],
    load: ({ formData }) => Effect.sync(() => { probe.body = formData?.get("color") ?? null }),
  })
  const routes = Route.tree([
    { path: "/__navigationFixture", route: home },
    { path: "/__postTarget", route: target },
  ])
  const targetHref = routes.href(target)
  navigation.addEventListener("navigate", (event) => {
    if (new URL(event.destination.url).pathname === targetHref) {
      probe.requests++
      if (event.formData) probe.submitter = event.sourceElement
    }
  })
  const router = yield* Router.make({ routes })
  yield* router.firstScreen
  router.subscribe((state) => {
    if (state.origin?.href === targetHref && state.origin.phase === "pending") {
      probe.sourcePreserved = state.origin.source === probe.submitter
    }
    probe.screen = state.screen.href
  })
  window.postProbe = Object.assign(probe, { release: () => Effect.runPromise(Deferred.succeed(release, undefined)) })
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(Session.anonymous), Effect.provide(Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory)))), Effect.provide(Navigation.layerBrowser(mode))))
