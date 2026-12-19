import { Context, Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { createServerEntry, type ServerEntryOptions } from "../../src/server"
import { App, Page } from "../../src/web"

const home = Page.define({ path: "/", view: (_, ui) => ui.el("main", {}) })
const app = App.define({ pages: [home] })
class User extends Context.Service<User, string>()("routes/User") {}
const routes = HttpRouter.add(
  "GET",
  "/api/user",
  Effect.map(User, (name) => HttpServerResponse.text(name)),
)
const layer = Layer.succeed(User, "Ada")
createServerEntry(app, { routes, appLayer: layer })
createServerEntry(app, { routes, requestLayer: () => layer })
// @ts-expect-error The route requires a User.
createServerEntry(app, { routes })
// @ts-expect-error Register routes with a Layer.
createServerEntry(app, { routes: { handleRequest: async () => new Response() } })

class Pool extends Context.Service<Pool, string>()("routes/Pool") {}
const both = HttpRouter.add(
  "GET",
  "/api/both",
  Effect.gen(function* () {
    return HttpServerResponse.text((yield* User) + (yield* Pool))
  }),
)
createServerEntry(app, {
  routes,
  appLayer: Layer.effect(
    User,
    Effect.gen(function* () {
      return "Ada"
    }),
  ),
})
createServerEntry(app, {
  routes: both,
  appLayer: Layer.effect(
    Pool,
    Effect.gen(function* () {
      return "db"
    }),
  ),
  requestLayer: () => Layer.effect(User, Pool),
})
// @ts-expect-error Providing only Pool still leaves User unsatisfied.
createServerEntry(app, {
  routes: both,
  appLayer: Layer.effect(
    Pool,
    Effect.gen(function* () {
      return "db"
    }),
  ),
})
const atRegistration = Layer.unwrap(
  Effect.map(User, (name) => HttpRouter.add("GET", "/api/user", HttpServerResponse.text(name))),
)
// @ts-expect-error A request service cannot be read when registering a route.
createServerEntry(app, { routes: atRegistration, appLayer: layer })
createServerEntry(app, { routes: atRegistration.pipe(Layer.provide(layer)) })

const options: ServerEntryOptions<typeof app, readonly [], readonly [], User> = { appLayer: layer }
createServerEntry(app, options)

// A generic host can forward its validated options without resolving each route first.
function host<R extends HttpRouter.HttpRouter | HttpRouter.Request<"Requires", User>>(
  options: ServerEntryOptions<typeof app, readonly [], readonly [], User, never, R>,
) {
  return createServerEntry(app, options)
}
host({ routes, appLayer: layer })

// Tools that inspect the entry signature can still configure request-only services.
const requestOnly = { requestLayer: () => layer } satisfies Parameters<typeof createServerEntry>[1]
createServerEntry(app, { ...requestOnly, routes })
