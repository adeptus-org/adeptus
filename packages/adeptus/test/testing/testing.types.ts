// What `@adeptus/core/testing` asks of a test: the services the app reads that it is
// not given, and the test's scope. Checked by tsc, never run.
import { Context, Effect, Layer, Schema, type Scope } from "effect"
import { FormAction, type InvalidRoutes } from "../../src"
import { ServerActions } from "../../src/server"
import type { InvalidShell } from "../../src/server"
import { Testing, type TestServer } from "../../src/testing"
import { App, Page } from "../../src/web"

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

class Notes extends Context.Service<Notes, { readonly read: (trail: string) => Effect.Effect<string> }>()(
  "types/Notes",
) {}
class Audit extends Context.Service<Audit, { readonly record: (entry: string) => Effect.Effect<void> }>()(
  "types/Audit",
) {}
const notes = Layer.succeed(Notes, Notes.of({ read: (trail) => Effect.succeed("Notes for " + trail) }))

const save = FormAction.define({
  input: Schema.Struct({ notes: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.flatMap(Notes, (service) => service.read(params.name)) },
  ssr: true,
  actions: { save },
  view: (page, { el }) => el("h1", {}, page.data),
})
const app = App.define({ pages: [trail] })
const saving = ServerActions.forPage(trail, {
  save: ({ input }) =>
    Effect.as(
      Effect.flatMap(Audit, (audit) => audit.record(input.notes)),
      "saved",
    ),
})

// The router asks for the app's services it is not given, and the test's scope.
const bare = Testing.router(app)
export const asksNotes: Same<Effect.Services<typeof bare>, Scope.Scope | Notes> = true
export const failsInvalidRoutes: Same<Effect.Error<typeof bare>, InvalidRoutes> = true
const given = Testing.router(app, { url: "/trails/Calima", services: notes })
export const givenNotes: Same<Effect.Services<typeof given>, Scope.Scope> = true

// It is the app's router, typed by its routes.
export const navigates = Effect.gen(function* () {
  const router = yield* given
  yield* router.navigate(app.href(trail, { name: "Calima" }))
  const screen = (yield* router.state).screen
  if (screen._tag === "Ready" && screen.routeId === "/trails/:name") {
    const data: string = screen.data
    return data
  }
  // @ts-expect-error the router links only to its own routes' params
  app.href(trail, { trail: "Calima" })
  return ""
})

// A Layer the services need is asked of the test.
const nested = Testing.router(app, {
  services: Layer.effect(
    Notes,
    Effect.map(Audit, () => Notes.of({ read: Effect.succeed })),
  ),
})
export const asksAudit: Same<Effect.Services<typeof nested>, Scope.Scope | Audit> = true

// The server asks for what its pages and the actions it serves read.
const server = Testing.server(app, { actions: saving })
// @ts-expect-error Query errors get their HTTP status from the schema, even in a test.
Testing.server(app, { queryStatus: () => 409 })
export const serverAsks: Same<Effect.Services<typeof server>, Scope.Scope | Notes | Audit> = true
export const serverFails: Same<Effect.Error<typeof server>, InvalidShell> = true
export const serverIs: Same<Effect.Success<typeof server>, TestServer> = true
const served = Testing.server(app, {
  services: Layer.merge(notes, Layer.succeed(Audit, { record: () => Effect.void })),
  actions: saving,
})
export const serverGiven: Same<Effect.Services<typeof served>, Scope.Scope> = true
// What a request builds for itself is over the request: its Notes are not asked of the test.
const perRequest = Testing.server(app, { requestLayer: () => notes })
export const requestGiven: Same<Effect.Services<typeof perRequest>, Scope.Scope> = true

// Its answers ask for nothing more.
export const answers = Effect.gen(function* () {
  const testServer = yield* served
  const response: Effect.Effect<Response> = testServer.fetch("/trails/Calima")
  const posted: Effect.Effect<Response> = testServer.submit("/trails/Calima", "save", { notes: "Muddy" })
  return [response, posted]
})
