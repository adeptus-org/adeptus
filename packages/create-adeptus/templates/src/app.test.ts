import { Effect, Layer } from "effect"
import { Router, Session } from "@adeptus/core"
import { Renderer, Store } from "@adeptus/core/advanced"
import { layerMemory } from "@adeptus/core/navigation"
import { expect, test } from "vite-plus/test"
import { app } from "./app"

// The router runs without a browser: in-memory history, no session, no cache
// and nothing drawing the screens.
const services = Layer.mergeAll(layerMemory("https://app.test/"), Session.anonymous, Store.none, Renderer.headless)

test("opens a trail from the list", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const router = yield* Router.make({ routes: app.tree })
      yield* router.firstScreen
      yield* router.navigate("/trails/Calima")
      expect((yield* router.state).screen).toMatchObject({
        _tag: "Ready",
        href: "/trails/Calima",
        data: "Notes for Calima",
      })
    }).pipe(Effect.scoped, Effect.provide(services)),
  ))
