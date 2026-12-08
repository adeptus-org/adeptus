import { Cause, Effect, Exit, Layer, Option, Schema } from "effect"
import { EventEmitter } from "node:events"
import { afterEach, expect, it, vi } from "vitest"
import { ProjectApi } from "../../src/demo/app/api"
import { atlasId, Project } from "../../src/demo/app/projects/domain"
import { SignedIn } from "../../src/demo/app/session"
import { HoldAlice, NextScenario, ProjectApiFake } from "../../src/demo/playground/api.fake"
import { projectsApi } from "../../src/demo/playground/backend/projects"
import { Query, Route, Router, Session } from "../../src/router"
import { Store, Navigation } from "../../src/router/advanced"
import { LoadDefect, LoadFailed } from "../../src/router/core/errors"

// From the review of a9f6224 (edge cases). Where the finding was a type that
// promised more than it held, the case is now a type error, kept as one.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const apiRun = <A, E>(read: (s: ProjectApi["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.flatMap(ProjectApi, read).pipe(
      Effect.provide(ProjectApiFake),
      Effect.provide(NextScenario.layer),
      Effect.provide(SignedIn.layerAs("alice")),
      Effect.provide(HoldAlice.layer),
    ),
  )

it("find no debe producir Project con una respuesta sin el UUID ni el resto del proyecto", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ title: 9 }))
  // Adapted: the original asked for a Project; the answer is now refused, in E.
  const exit = await apiRun((s) => Effect.exit(s.find(atlasId)))
  expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(true)
  const project = await apiRun((s) => Effect.option(s.find(atlasId)))
  expect(Option.isNone(project) || Schema.is(Project)(project.value)).toBe(true)
})

it("la lista debe fallar si el servidor devuelve 503 en JSON", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ message: "indisponible" }, { status: 503 }))
  const exit = await apiRun((s) => Effect.exit(s.list("")))
  expect(exit._tag).toBe("Failure")
})

it("fallo de red del catálogo llega como error recuperable, no como Die", async () => {
  vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")))
  const exit = await apiRun((s) => Effect.exit(s.list("")))
  expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(true)
})

it("no debe aceptar una Cause que sea un número", () => {
  const decoded = Schema.decodeUnknownOption(LoadDefect)({ _tag: "LoadDefect", routeId: "r", cause: 42 })
  expect(Option.isNone(decoded)).toBe(true)
})

export function genericAnnotation() {
  // @ts-expect-error The constructor takes the payload its type parameter names.
  const bad: LoadFailed<number> = new LoadFailed<number>({ routeId: "r", error: "bad" })
  return bad
}

it("una anotación genérica de LoadFailed conserva el contrato de la construcción", () => {
  const good = new LoadFailed<number>({ routeId: "r", error: 7 })
  expect(typeof good.error).toBe("number")
})

it("una escritura de caché incompatible no debe romper una ruta persistida", async () => {
  class Count extends Query.Service<Count>()("review/Count", { success: Schema.Number, staleTime: "1 minute" }) {}
  const page = Route.define({ id: "r", load: () => Route.query(Count, {}), persist: true })
  const project = Count.keyOf({})!
  const observation = await Effect.runPromise(
    Effect.gen(function*() {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/", route: page }]) })
      yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Ready"))
      const typed = page.cacheKey({ params: {}, url: new URL("https://example.test/") })
      if (Math.random() > 2) {
        // @ts-expect-error A plain string is no key: it says nothing of the value.
        yield* router.store.set(project, "incompatible")
        // @ts-expect-error The route's key says its value is a number.
        yield* router.store.set(typed, "incompatible")
      }
      // Past the types (a key made untyped on purpose): refused at run time.
      const write = yield* Effect.exit(router.store.set(Store.key<unknown>(project), "incompatible"))
      yield* Effect.yieldNow
      const screen = router.snapshot().screen
      if (screen._tag !== "Ready") return null
      const staticallyNumber: number = screen.data
      return { refused: Exit.isFailure(write) && Cause.hasDies(write.cause), data: typeof staticallyNumber }
    }).pipe(
      Effect.scoped,
      Effect.provide(Count.toLayer(() => Effect.succeed(7))),
      Effect.provide(Layer.merge(Store.layerMemory, Session.anonymous)),
      Effect.provide(Navigation.layerMemory("https://example.test/")),
    ),
  )
  expect(observation).toEqual({ refused: true, data: "number" })
})

it("server rechaza JSON null antes de la escritura del titulo", async () => {
  vi.useFakeTimers()
  const request = Object.assign(new EventEmitter(), { method: "POST", url: "/api/projects/" + atlasId + "/title" })
  const response = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() }
  const handle = projectsApi()
  handle(request as never, response as never, () => {})
  request.emit("data", Buffer.from("null"))
  request.emit("end")
  await vi.runAllTimersAsync()
  expect(response.statusCode).toBeGreaterThanOrEqual(400)
})
