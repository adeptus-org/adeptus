// A `no-store` answer a server's render drew the first screen with answers that
// screen's first decision and nothing else: once the screen is left, the router holds
// it nowhere, not in what it decided of the render's keys either.
import { setFlagsFromString } from "node:v8"
import { runInNewContext } from "node:vm"
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

setFlagsFromString("--expose-gc")
const gc: () => void = runInNewContext("gc")

const Account = Schema.Struct({ name: Schema.String })
const accountQ = Query.define("retention/once/account", {
  args: {},
  success: Account,
  freshness: "http",
  fetch: (_, ctx) =>
    Effect.sync(() => {
      ctx.respond(new Headers({ "cache-control": "private, no-store" }))
      return { name: "from the network" }
    }),
})
const account = Route.define({ id: "account", query: () => Route.query(accountQ, {}) })
const other = Route.define({ id: "other", load: () => Effect.succeed("other") })
const routes = Route.tree([
  { path: "/account", route: account },
  { path: "/other", route: other },
])

it("lets go of the first screen's no-store value once that screen is left", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const memory = yield* Navigation.makeMemory("https://app.test/account")
        const router = yield* Router.make({
          routes,
          hydrate: {
            identity: "",
            entries: [],
            initialData: [
              { key: accountQ.keyOf({})!, query: "retention/once/account", value: { name: "from the render" } },
            ],
          },
        }).pipe(Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)))
        yield* router.firstScreen
        // The decoded value the first screen drew, and an object nobody else holds: the control.
        const held = yield* Effect.sync(() => {
          const screen = router.snapshot().screen
          expect(screen._tag === "Ready" && screen.data).toEqual({ name: "from the render" })
          return { value: new WeakRef(screen._tag === "Ready" ? Object(screen.data) : {}), control: new WeakRef({}) }
        })
        yield* router.navigate("/other")
        expect(router.snapshot().screen._tag).toBe("Ready")
        for (let round = 0; round < 5 && held.value.deref() !== undefined; round++) {
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)))
          gc()
        }
        expect(held.control.deref()).toBeUndefined()
        expect(held.value.deref()).toBeUndefined()
      }),
    ).pipe(Effect.provide(Layer.mergeAll(layerMemory, headless))),
  ))
