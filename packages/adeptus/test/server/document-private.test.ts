// A document drawn with a read nobody may keep (`no-store`), or one whose late entries
// nobody knows yet, goes `private, no-store` whatever the app's headers ask, and the
// handler says so in the log. One drawn with reads that may be kept keeps the app's.
import { Effect, Logger, Option, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { ServerRouter } from "../../src/server"
import { Page, WebRouter } from "../../src/web"
import { routerOf } from "../support/router"
import { DocumentShell, served } from "../support/served"
import { headless } from "../support/headless"

const shell = DocumentShell.layer("<html><body><main><!--router-view--></main><!--router-tail--></body></html>")
const PUBLIC = { "cache-control": "public, max-age=60" }

const capturing = () => {
  const logged: Array<string> = []
  const capture = Logger.make(({ message, logLevel }) => {
    logged.push([logLevel, ...[message].flat().map(String)].join(": "))
  })
  return { logged, layer: Logger.layer([capture]) }
}

const appWith = (name: string, policy: string, resources: boolean) => {
  const title = Query.define(`${name}/title`, {
    success: Schema.String,
    fetch: (_, { respond }) =>
      Effect.sync(() => {
        respond(new Headers({ "cache-control": policy }))
        return "title"
      }),
  })
  const later = Query.define(`${name}/later`, {
    success: Schema.String,
    fetch: () => Effect.as(Effect.sleep("20 millis"), "later"),
  })
  const page = Route.define({
    id: "page",
    query: () => Route.query(title, {}),
    // A resource still loading as the first screen goes: its entry follows it.
    resources: () =>
      Object.fromEntries(
        Option.toArray(Option.as(Option.liftPredicate(resources, Boolean), ["later", Route.query(later, {})] as const)),
      ),
  })
  return WebRouter.define({
    router: routerOf([{ path: "/docs", route: page }]),
    pages: { page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, p.data)) } } },
  })
}

it.effect.each([
  ["open", 200],
  ["redirect", 302],
  ["refused", 403],
  ["failed load", 422],
  ["failed response", 422],
] as const)("keeps the request's read policy through a %s outcome", ([outcome, status]) =>
  Effect.gen(function* () {
    const observed = Query.define("document/observed", {
      success: Schema.Number,
      fetch: (_, { respond }) =>
        Effect.sync(() => {
          respond(new Headers({ "cache-control": "no-store" }))
          return 1
        }),
    })
    const data = Query.define("document/page", {
      success: Schema.Number,
      error: Schema.String,
      fetch: (_, { respond }) =>
        Effect.gen(function* () {
          if (outcome === "failed response") {
            respond(new Headers({ "cache-control": "no-store" }))
            return yield* Effect.fail("unavailable")
          }
          if (outcome === "failed load") {
            yield* Effect.orDie(observed.get({}))
            return yield* Effect.fail("unavailable")
          }
          return 2
        }),
    })
    const page = Route.define({
      id: "page",
      guard: () =>
        Effect.gen(function* () {
          if (outcome === "open" || outcome === "redirect" || outcome === "refused")
            yield* Effect.orDie(observed.get({}))
          if (outcome === "redirect") return yield* Route.redirect("/next")
          if (outcome === "refused") return yield* Effect.fail("unavailable")
        }),
      query: () => Route.query(data, {}),
    })
    const app = WebRouter.define({
      router: routerOf([{ path: "/docs", route: page }]),
      pages: { page: { views: { ready: Page.template(page, (p, ui) => ui.el("p", {}, String(p.data))) } } },
    })
    const { logged, layer } = capturing()
    const response = yield* served(
      ServerRouter.handler(app, { headers: () => PUBLIC }),
      shell,
    )(new Request("https://app.test/docs")).pipe(Effect.provide(headless), Effect.provide(layer))
    yield* Effect.promise(() => response.text())
    expect(response.status).toBe(status)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(logged.filter((line) => line.includes("a no-store read"))).toHaveLength(1)
  }),
)

const serve = (app: ReturnType<typeof appWith>) => {
  const { logged, layer } = capturing()
  return Effect.gen(function* () {
    const response = yield* served(
      ServerRouter.handler(app, { headers: () => PUBLIC }),
      shell,
    )(new Request("https://app.test/docs"))
    yield* Effect.promise(() => response.text())
    return { control: response.headers.get("cache-control"), logged }
  }).pipe(Effect.provide(headless), Effect.provide(layer))
}

it.effect("a document drawn with a no-store read goes private, no-store, and the log says so", () =>
  Effect.gen(function* () {
    const { control, logged } = yield* serve(appWith("private/no-store", "no-store", false))
    expect(control).toBe("private, no-store")
    expect(
      logged.filter((line) => line.startsWith("Warn") && line.includes("a no-store read") && line.includes("/docs")),
    ).toHaveLength(1)
  }),
)

it.live("a document whose late entries follow it goes private, no-store", () =>
  Effect.gen(function* () {
    const { control, logged } = yield* serve(appWith("private/late", "max-age=60", true))
    expect(control).toBe("private, no-store")
    expect(logged.some((line) => line.startsWith("Warn") && line.includes("late entries"))).toBe(true)
  }),
)

it.effect("a document drawn with reads that may be kept keeps the app's headers", () =>
  Effect.gen(function* () {
    const { control, logged } = yield* serve(appWith("private/public", "max-age=60", false))
    expect(control).toBe("public, max-age=60")
    expect(logged.filter((line) => line.startsWith("Warn"))).toEqual([])
  }),
)
