import { Cause, Effect, Exit, Option, Schema } from "effect"
import { EventEmitter } from "node:events"
import { afterEach, expect, it, vi } from "vite-plus/test"
import { ProjectApi } from "../src/app/api"
import { atlasId, Project } from "../src/app/projects/domain"
import { SignedIn } from "../src/app/session"
import { HoldAlice, NextScenario, ProjectApiFake } from "../src/playground/api.fake"
import { projectsApi } from "../src/playground/backend/projects"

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
