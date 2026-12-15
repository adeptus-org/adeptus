// What a route asks the app for never includes a Scope: the router runs each load,
// resource, action and guard in one of its own, and closes it when the work ends.
import { Context, Effect, Layer, Schema } from "effect"
import type { Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import type { ServicesOf } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

class Ledger extends Context.Service<Ledger, { readonly name: string }>()("test/scope/Ledger") {}

const events: Array<string> = []
const held = (name: string) =>
  Effect.acquireRelease(
    Effect.sync(() => events.push(`open ${name}`)),
    () => Effect.sync(() => events.push(`close ${name}`)),
  )

class Notes extends Query.Service<Notes>()("test/scope/Notes", { success: Schema.String, staleTime: "1 minute" }) {
  static readonly layer = this.toLayer(() => Effect.as(held("fetch"), "notes"))
}

const page = Route.define({
  id: "page",
  guard: () => Effect.asVoid(held("guard")),
  load: () => Effect.as(held("load"), "page"),
  resources: () => ({ notes: Route.query(Notes, {}) }),
  actions: ({ action }) => ({ save: action({ run: () => Effect.as(held("action"), "saved") }) }),
})
const ledger = Route.define({
  id: "ledger",
  load: () =>
    Effect.andThen(
      held("ledger"),
      Effect.map(Ledger, (ledger) => ledger.name),
    ),
})

// The types: no Scope left for the app to give, but a service of the app's still asked
// for: the query the resource reads, and a business service.
export const scopeFree: [Extract<ServicesOf<typeof page>, Scope.Scope>] extends [never] ? true : false = true
export const pageAsks: [ServicesOf<typeof page>] extends [Notes] ? true : false = true
// @ts-expect-error A business service the route reads is still the app's to give.
export const ledgerFree: [ServicesOf<typeof ledger>] extends [never] ? true : false = true
export const ledgerOnly: [ServicesOf<typeof ledger>] extends [Ledger] ? true : false = true

describe("the router's own scopes", () => {
  it("open and close what a guard, a load, a resource and an action acquire, with no Scope from the app", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        events.length = 0
        const memory = yield* Navigation.makeMemory("https://app.test/page")
        const router = yield* Router.make({ routes: Route.tree([{ path: "/page", route: page }]) }).pipe(
          Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
        )
        yield* router.firstScreen
        yield* Effect.sleep("20 millis")
        yield* router.act(page, "save", "/page")
        for (const name of ["guard", "load", "fetch", "action"]) {
          expect(events).toContain(`open ${name}`)
        }
        // A guard borrows the attempt's scope, including on direct actions.
        expect(events.filter((event) => event === "close guard")).toHaveLength(2)
        for (const name of ["load", "fetch", "action"]) {
          expect(events).toContain(`close ${name}`)
        }
      }).pipe(Effect.scoped, Effect.provide(Notes.layer), Effect.provide(Layer.merge(layerMemory, headless))),
    ))
})
