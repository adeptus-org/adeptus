// `@adeptus/core/testing`: an app's router over a history in memory and its server in
// process, with the app's services and nothing else to provide.
import { Context, Effect, Exit, Fiber, Layer, Ref, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { FormAction, Query, Session } from "../../src"
import { layerMemory } from "../../src/navigation"
import { CurrentRequest, ServerActions } from "../../src/server"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

class Notes extends Context.Service<
  Notes,
  {
    readonly read: (trail: string) => Effect.Effect<string>
    readonly write: (trail: string, text: string) => Effect.Effect<void>
  }
>()("testing/Notes") {
  static readonly memory = Layer.effect(
    Notes,
    Effect.gen(function* () {
      const kept = yield* Ref.make(new Map([["Calima", "Muddy after rain"]]))
      return Notes.of({
        read: (trail) => Effect.map(Ref.get(kept), (notes) => notes.get(trail) ?? "No notes"),
        write: (trail, text) => Ref.update(kept, (notes) => new Map(notes).set(trail, text)),
      })
    }),
  )
}

const save = FormAction.define({
  input: Schema.Struct({ notes: Schema.Trim.check(Schema.isNonEmpty({ message: "Write a note" })) }),
  success: Schema.String,
  error: Schema.String,
})
const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.flatMap(Notes, (notes) => notes.read(params.name)) },
  ssr: true,
  actions: { save },
  view: (page, { el }) => el("article", {}, el("h1", {}, page.params.name), el("p", {}, page.data)),
})
const report = Page.define({
  path: "/report",
  load: () => Effect.as(Effect.sleep("2 seconds"), "Ready"),
  view: (page, { el }) => el("h1", {}, page.data),
})
const app = App.define({ pages: [home, trail, report] })

const saving = ServerActions.forPage(trail, {
  save: ({ params, input }) =>
    Effect.as(
      Effect.flatMap(Notes, (notes) => notes.write(params.name, input.notes)),
      "saved",
    ),
})

describe("Testing.router", () => {
  it.effect("navigates an app and reads what its pages load, with the services it is given", () =>
    Effect.gen(function* () {
      const router = yield* Testing.router(app, { services: Notes.memory })
      expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", href: "/" })
      yield* router.navigate(app.href(trail, { name: "Calima" }))
      expect((yield* router.state).screen).toMatchObject({
        _tag: "Ready",
        href: "/trails/Calima",
        data: "Muddy after rain",
      })
    }),
  )

  it.effect("starts the history at url: a path, or a whole address", () =>
    Effect.gen(function* () {
      const path = yield* Testing.router(app, { url: "/trails/Dapa", services: Notes.memory })
      expect((yield* path.state).screen).toMatchObject({ href: "/trails/Dapa", data: "No notes" })
      const whole = yield* Testing.router(app, { url: "https://trails.test/trails/Pance", services: Notes.memory })
      expect((yield* whole.state).screen).toMatchObject({ href: "/trails/Pance" })
    }),
  )

  it.effect("holds a slow navigation until the TestClock moves", () =>
    Effect.gen(function* () {
      const router = yield* Testing.router(app, { services: Notes.memory })
      const task = yield* Effect.forkChild(router.navigate("/report"))
      yield* TestClock.adjust("1 second")
      expect((yield* router.state).screen.href).toBe("/")
      expect((yield* router.state).origin?.phase).toBe("pending")
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(task)
      expect((yield* router.state).screen).toMatchObject({ href: "/report", data: "Ready" })
    }),
  )

  it.effect("returns once the first screen is decided: forked, it waits for the clock too", () =>
    Effect.gen(function* () {
      const starting = yield* Effect.forkChild(Testing.router(app, { url: "/report", services: Notes.memory }))
      yield* TestClock.adjust("1 second")
      expect(starting.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust("1 second")
      const router = yield* Fiber.join(starting)
      expect((yield* router.state).screen).toMatchObject({ href: "/report", data: "Ready" })
    }),
  )

  it.effect("lets the services replace what it stands on", () =>
    Effect.gen(function* () {
      const router = yield* Testing.router(app, {
        services: Layer.mergeAll(Notes.memory, layerMemory("https://app.test/trails/Farallones")),
      })
      expect((yield* router.state).screen.href).toBe("/trails/Farallones")
    }),
  )

  it.effect("closes the router with the test's scope", () =>
    Effect.gen(function* () {
      const router = yield* Effect.scoped(Testing.router(app, { services: Notes.memory }))
      const exit = yield* Effect.exit(router.navigate("/trails/Calima"))
      expect(Exit.isFailure(exit)).toBe(true)
    }),
  )
})

describe("Testing.server", () => {
  it.effect("serves the same Unicode address that the app links to and navigates to", () =>
    Effect.gen(function* () {
      const cafe = Page.define({ path: "/café", view: (_, ui) => ui.el("h1", {}, "Café") })
      const site = App.define({ pages: [home, cafe] })
      const href = site.href(cafe)
      const server = yield* Testing.server(site)
      const response = yield* server.fetch(href)
      const html = yield* Effect.promise(() => response.text())
      expect(response.status).toBe(200)
      expect(html).toMatch(/<h1\b[^>]*>Café<\/h1>/)
      const router = yield* Testing.router(site)
      yield* router.navigate(href)
      expect((yield* router.state).screen).toMatchObject({ _tag: "Ready", routeId: "/café", href: "/caf%C3%A9" })
    }),
  )

  it.effect("draws a document with what its pages load", () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, { services: Notes.memory })
      const response = yield* server.fetch("/trails/Calima")
      expect(response.status).toBe(200)
      const html = yield* Effect.promise(() => response.text())
      expect(html).toContain("<h1>Calima</h1>")
      expect(html).toContain("Muddy after rain")
      const missing = yield* server.fetch("/nowhere")
      yield* Effect.promise(async () => missing.body?.cancel())
      expect(missing.status).toBe(404)
    }),
  )

  it.effect("saves a form, and the next document reads what it wrote", () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, { services: Notes.memory, actions: saving })
      const saved = yield* server.submit("/trails/Dapa", "save", { notes: " Closed in winter " })
      expect(saved.status).toBe(303)
      expect(saved.headers.get("location")).toBe("/trails/Dapa")
      const html = yield* Effect.flatMap(server.fetch("/trails/Dapa"), (response) =>
        Effect.promise(() => response.text()),
      )
      expect(html).toContain("Closed in winter")
    }),
  )

  it.effect("answers a refused form with its page drawn again, 422", () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, { services: Notes.memory, actions: saving })
      const refused = yield* server.submit("/trails/Dapa", "save", { notes: "  " })
      expect(refused.status).toBe(422)
      expect(yield* Effect.promise(() => refused.text())).toContain("<h1>Dapa</h1>")
    }),
  )

  it.effect("answers a form nobody binds, and any other method, 404", () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, { services: Notes.memory })
      expect((yield* server.submit("/trails/Dapa", "save", { notes: "Open" })).status).toBe(404)
      expect((yield* server.fetch("/trails/Dapa", { method: "DELETE" })).status).toBe(404)
    }),
  )

  it.effect("serves query endpoints at their paths", () =>
    Effect.gen(function* () {
      const Weather = Query.define("testing/Weather", {
        args: { trail: Schema.String },
        success: Schema.String,
        error: Schema.String,
        fetch: ({ trail }) => Effect.succeed("Sunny on " + trail),
      })
      const server = yield* Testing.server(app, {
        services: Notes.memory,
        queries: [Query.endpoint(Weather, { path: "/data/weather", onTransportError: () => "offline" })],
      })
      const args = new URLSearchParams({ args: JSON.stringify({ trail: "Pance" }) })
      const response = yield* server.fetch("/data/weather?" + args)
      expect(yield* Effect.promise(() => response.json())).toBe("Sunny on Pance")
    }),
  )

  it.effect("builds requestLayer for each request, over the request", () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, {
        requestLayer: (request) =>
          Layer.mergeAll(
            Session.fixed(request.headers.get("x-user") ?? "guest"),
            Layer.effect(
              Notes,
              Effect.map(CurrentRequest, (current) =>
                Notes.of({
                  read: () => Effect.succeed("Read for " + (current._tag === "Some" ? current.value.url : "none")),
                  write: () => Effect.void,
                }),
              ),
            ),
          ),
      })
      const response = yield* server.fetch("/trails/Calima")
      expect(yield* Effect.promise(() => response.text())).toContain("Read for https://app.test/trails/Calima")
    }),
  )

  it.effect("draws documents into the shell it is given", () =>
    Effect.gen(function* () {
      const server = yield* Testing.server(app, {
        services: Notes.memory,
        shell: `<html><head><title>Trails</title></head><body><div id="view"><!--router-view--></div><!--router-tail--></body></html>`,
      })
      const html = yield* Effect.flatMap(server.fetch("/"), (response) => Effect.promise(() => response.text()))
      expect(html).toContain('<div id="view"><h1 ')
    }),
  )

  it.effect("fails with InvalidShell for a shell without its marks", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Testing.server(app, { services: Notes.memory, shell: "<html></html>" }))
      expect(exit).toMatchObject({ _tag: "Failure" })
    }),
  )
})
