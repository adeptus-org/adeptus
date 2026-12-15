import { Deferred, Effect, Layer } from "effect"
import { Route, Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import * as Navigation from "@adeptus/core/navigation"
import * as Templates from "@adeptus/core/renderer/template"
import * as Cache from "@adeptus/core/cache"

const mode = new URL(location.href).searchParams.get("mode")
const services = Layer.mergeAll(
  Session.anonymous,
  Navigation.layerBrowser(mode),
  Renderer.headless,
  Templates.layer,
  Store.layer.pipe(Layer.provideMerge(Store.ports(Cache.memory))),
)

Effect.runFork(
  Effect.gen(function* () {
    const release = yield* Deferred.make()
    const probe = { guarded: 0, requests: 0 }
    const home = Route.define({ id: "home", load: () => Effect.void })
    const target = Route.define({
      id: "target",
      guard: () =>
        Effect.gen(function* () {
          probe.guarded++
          yield* Deferred.await(release)
        }),
      load: ({ formData }) =>
        Effect.sync(() => {
          probe.body = formData?.get("color") ?? null
        }),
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
  }).pipe(Effect.scoped, Effect.provide(services)),
)
