// Authorize before opening the layout's Layer or running branch loads.
import { Context, Effect, Exit, Layer, Option, Schema } from "effect"
import { parseHTML } from "../support/html"
import { describe, expect, it } from "@effect/vitest"
import { Route, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { ServerRouter } from "../../src/server"
import { WebRouter } from "../../src/web"
import type { AnyRoute, RouterService } from "../../src"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { layerMemory, testCache } from "../support/defaults"
import { headless } from "../support/headless"

class CurrentUser extends Context.Service<CurrentUser, { readonly name: string }>()("test/guards/CurrentUser") {}
class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
  where: Schema.Literals(["origin", "destination"]),
}) {}

function app(signedIn: { name: string } | null, refuse: "origin" | "destination" | null = null) {
  const log: Array<string> = []
  const user = Option.fromNullOr(signedIn)
  const requireAdmin = () =>
    Effect.gen(function* () {
      log.push("guard: user")
      const member = yield* Option.match(user, { onNone: () => Route.redirect("/login"), onSome: Effect.succeed })
      log.push(`guard: admin ${member.name}`)
      yield* Option.match(Option.fromNullOr(refuse), {
        onNone: () => Effect.void,
        onSome: (where) => Effect.fail(new Forbidden({ where })),
      })
    })
  const memberLayer = Layer.effect(
    CurrentUser,
    Effect.gen(function* () {
      log.push("acquire")
      return yield* Effect.fromOption(user, () => new Forbidden({ where: "origin" }))
    }),
  )
  const users = Route.define({
    id: "users",
    load: () =>
      Effect.gen(function* () {
        const user = yield* CurrentUser
        log.push("load: users")
        return `users for ${user.name}`
      }),
    actions: ({ action }) => ({ remove: action({ run: () => Effect.sync(() => log.push("run: remove")) }) }),
  })
  const settings = Route.define({
    id: "settings",
    load: () => Effect.sync(() => (log.push("load: settings"), "settings")),
  })
  const admin = Route.define({
    id: "admin",
    guard: requireAdmin,
    provides: memberLayer,
    load: () => Effect.sync(() => (log.push("load: admin"), "admin")),
    onLoadError: (error: Forbidden) => error.where,
  })
  const login = Route.define({ id: "login", load: () => Effect.succeed("login") })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return {
    log,
    routes: [
      { path: "/", route: home },
      { path: "/login", route: login },
      {
        path: "/admin",
        layout: admin,
        children: [
          { path: "users", route: users },
          { path: "settings", route: settings },
        ],
      },
    ] as const,
    users,
    settings,
    admin,
    login,
    home,
  }
}

const settle = (router: RouterService<AnyRoute>) =>
  Effect.gen(function* () {
    yield* Effect.sleep("5 millis")
    while (router.snapshot().pending || router.snapshot().screen._tag === "Loading") yield* Effect.sleep("5 millis")
  })

const run = <A>(
  start: string,
  a: ReturnType<typeof app>,
  body: (
    router: RouterService<AnyRoute>,
    memory: Effect.Success<ReturnType<typeof Navigation.makeMemory>>,
  ) => Effect.Effect<A, unknown>,
) =>
  Effect.gen(function* () {
    const memory = yield* Navigation.makeMemory(`https://app.test${start}`)
    // No CurrentUser from the app: the layout provides it to its branch.
    const router = yield* Router.make({ routes: Route.tree(a.routes) }).pipe(
      Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
    )
    yield* settle(router)
    return yield* body(router, memory)
  }).pipe(Effect.provide(Layer.merge(layerMemory, headless)))

describe("guards", () => {
  it.live("run before opening the services a child reads", () => {
    const a = app({ name: "ana" })
    return run("/", a, (router) =>
      Effect.gen(function* () {
        yield* router.navigate("/admin/users")
        const screen = router.snapshot().screen
        expect(screen._tag === "Ready" && screen.data).toBe("users for ana")
        expect(a.log).toEqual(["guard: user", "guard: admin ana", "acquire", "load: admin", "load: users"])
      }),
    )
  })

  it.live("a refused branch reads nothing it guards, and the failure is the route's", () => {
    const a = app({ name: "ana" }, "destination")
    return run("/", a, (router, memory) =>
      Effect.gen(function* () {
        yield* Effect.exit(router.navigate("/admin/users"))
        expect(a.log).toEqual(["guard: user", "guard: admin ana"])
        const screen = router.snapshot().screen
        expect(screen._tag === "Failed" && screen.routeId).toBe("admin")
        expect(screen._tag === "Failed" && screen.error._tag === "LoadFailed" && screen.error.error).toMatchObject({
          _tag: "Forbidden",
        })
        expect(memory.url().pathname).toBe("/admin/users")
      }),
    )
  })

  it.live("a refusal shown at its origin keeps the URL where it was, on the link", () => {
    const a = app({ name: "ana" }, "origin")
    return run("/", a, (router, memory) =>
      Effect.gen(function* () {
        const failed = yield* Effect.flip(router.navigate("/admin/users"))
        expect(failed._tag).toBe("LoadFailed")
        expect(memory.url().pathname).toBe("/")
        expect(router.link(router.snapshot(), "/admin/users")._tag).toBe("Failed")
      }),
    )
  })

  it.live("a redirect on a click ends at its target, with no entry of the guarded address, told once", () => {
    const a = app(null)
    return run("/", a, (router, memory) =>
      Effect.gen(function* () {
        const result = yield* router.navigate("/admin/users")
        expect(result).toEqual({ _tag: "Committed", href: "/login" })
        expect(memory.entries()).toEqual(["/", "/login"])
        expect(router.snapshot().screen.routeId).toBe("login")
        expect(a.log).toEqual(["guard: user"])
      }),
    )
  })

  it.live("the first screen of a guarded address is replaced by the redirect's", () => {
    const a = app(null)
    return run("/admin/users", a, (router, memory) =>
      Effect.gen(function* () {
        yield* settle(router)
        expect(memory.entries()).toEqual(["/login"])
        expect(router.snapshot().screen.routeId).toBe("login")
        expect(router.redirected()).toEqual({ href: "/login", status: 302 })
      }),
    )
  })

  it.live("moving between children reruns the guard while retaining the layout service", () => {
    const a = app({ name: "ana" })
    return run("/", a, (router) =>
      Effect.gen(function* () {
        yield* router.navigate("/admin/users")
        yield* router.navigate("/admin/settings")
        yield* router.navigate("/admin/users")
        expect(a.log.filter((line) => line.startsWith("guard"))).toEqual([
          "guard: user",
          "guard: admin ana",
          "guard: user",
          "guard: admin ana",
          "guard: user",
          "guard: admin ana",
        ])
        expect(a.log.filter((line) => line === "acquire")).toHaveLength(1)
      }),
    )
  })

  it.live("an action sent straight to a guarded address is refused before it runs", () => {
    const a = app({ name: "ana" }, "destination")
    return run("/", a, (router) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(router.act(a.users, "remove", "/admin/users"))
        expect(Exit.isFailure(exit)).toBe(true)
        expect(a.log).toEqual(["guard: user", "guard: admin ana"])
      }),
    )
  })

  it.effect("on a server, a redirect is a 302 before anything is drawn or loaded", () =>
    Effect.gen(function* () {
      const a = app(null)
      const text = (document: Document, value: string) => document.createTextNode(value)
      const site = WebRouter.define({
        router: routerOf(a.routes),
        pages: {
          home: { views: { ready: (props) => text(props.document, props.data) } },
          login: { views: { ready: (props) => text(props.document, props.data) } },
          admin: { views: { ready: (props) => props.document.createElement("section") } },
          users: { views: { ready: (props) => text(props.document, props.data) } },
          settings: { views: { ready: (props) => text(props.document, props.data) } },
        },
      })
      const handle = served(
        ServerRouter.handler(site, { cache: testCache }),
        DocumentShell.layerDom({
          template: `<!doctype html><html><body><main id="view"></main></body></html>`,
          parse: (html) => parseHTML(html),
        }),
      )
      const response = yield* Effect.provide(handle(new Request("https://app.test/admin/users")), headless)
      expect(response.status).toBe(302)
      expect(response.headers.get("location")).toBe("https://app.test/login")
      expect(a.log.filter((line) => line.startsWith("load"))).toEqual([])
    }),
  )
})
