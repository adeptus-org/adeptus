import { Context, Effect, Layer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { createServerEntry } from "../../src/server"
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
