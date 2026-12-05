import { Context, Effect, Layer, Ref, Schema } from "effect"

export const ProjectId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("ProjectId"))
export type ProjectId = typeof ProjectId.Type
export const Artwork = Schema.Literals(["atlas", "orbita", "prisma"])
export type Artwork = typeof Artwork.Type
const projectId = Schema.decodeUnknownSync(ProjectId)

export const ProjectCard = Schema.Struct({
  id: ProjectId,
  artwork: Artwork,
  title: Schema.String,
  discipline: Schema.String,
})
export type ProjectCard = typeof ProjectCard.Type

/** The project as the loader returns it, and as the history entry keeps it. */
export const Project = Schema.Struct({
  ...ProjectCard.fields,
  summary: Schema.String,
  year: Schema.Number,
  favorite: Schema.Boolean,
})
export type Project = typeof Project.Type

export const atlasId = projectId("e5696d41-50d9-4ee1-8dfe-44c16eca044d")

const projectNotes: Record<Artwork, ReadonlyArray<string>> = {
  atlas: ["Seis recorridos trazados a partir de caminatas de campo.", "Edición a dos tintas sobre papel sin estucar."],
  orbita: ["Tres formatos de cartel comparten una sola retícula.", "El sistema se adapta a los títulos y los créditos de cada película."],
  prisma: ["Las fotografías se hicieron con luz natural y fondos translúcidos.", "Los cortes diagonales conectan las piezas de la colección."],
}

const projectMembers: Record<Artwork, ReadonlyArray<string>> = {
  atlas: ["Lucía Ferrer, edición", "Tomás Rey, cartografía"],
  orbita: ["Ana Ibarra, dirección", "Martín Soto, tipografía", "Julia Paz, animación"],
  prisma: ["Carla Núñez, fotografía", "Diego Vela, dirección de arte"],
}

/** A failure the loader expects, typed all the way to the view. */
export class ProjectFailure extends Schema.TaggedError<ProjectFailure>()("ProjectFailure", {
  presentation: Schema.Literals(["origin", "destination"]),
  message: Schema.String,
}) {}

/** A change the server refused: the action's typed error. */
export class ChangeRefused extends Schema.TaggedError<ChangeRefused>()("ChangeRefused", {
  message: Schema.String,
}) {}

export type Scenario = "success" | "origin" | "destination" | "action"

/** What the next project load does. The demo's panel sets it; a test sets its own. */
export class NextScenario extends Context.Service<NextScenario, Ref.Ref<Scenario>>()("demo/NextScenario") {
  static readonly layer = Layer.effect(NextScenario, Ref.make<Scenario>("success"))
}

export interface ProjectApiShape {
  readonly list: (query: string) => Effect.Effect<ReadonlyArray<ProjectCard>>
  readonly find: (id: ProjectId) => Effect.Effect<Project, ProjectFailure>
  readonly toggleFavorite: (id: ProjectId) => Effect.Effect<Project, ChangeRefused>
  readonly rename: (id: ProjectId, title: string) => Effect.Effect<Project, ChangeRefused>
  readonly notes: (artwork: Artwork) => Effect.Effect<ReadonlyArray<string>>
  readonly members: (artwork: Artwork) => Effect.Effect<ReadonlyArray<string>>
  /** From a real HTTP endpoint, which says in its headers how long it is fresh. */
  readonly activity: (request: {
    readonly cache?: RequestCache | undefined
    readonly respond?: ((response: Response) => void) | undefined
  }) => Effect.Effect<Activity, ActivityUnavailable>
}

export interface Activity {
  readonly generatedAt: string
  readonly items: ReadonlyArray<ActivityItem>
}

export class ActivityUnavailable extends Schema.TaggedError<ActivityUnavailable>()("ActivityUnavailable", {
  message: Schema.String,
}) {}

export interface ActivityItem {
  readonly when: string
  readonly what: string
}

/** The loaders' dependency, declared in their type and provided by a Layer. */
export class ProjectApi extends Context.Service<ProjectApi, ProjectApiShape>()("demo/ProjectApi") {
  /** The catalog on the demo's server (server/projects.ts): what an action changes
   * there is what every later read gets. Notes and members stay in memory. */
  static readonly fake = () =>
    Layer.effect(
      ProjectApi,
      Effect.gen(function*() {
        const scenario = yield* NextScenario
        const json = (url: string, init?: RequestInit) =>
          Effect.tryPromise({
            try: async (signal) => {
              const response = await fetch(url, { ...init, signal })
              return { ok: response.ok, body: await response.json() as Record<string, unknown> }
            },
            catch: () => ({ message: "No se pudo contactar con el servidor." }),
          })
        // A scenario other than success is spent by the call it is meant for.
        const next = (forAction: boolean) =>
          Ref.modify(scenario, (now) =>
            (now === "action") === forAction && now !== "success" ? [now, "success" as const] : [null, now]
          )
        const change = (id: ProjectId, path: string, body?: unknown) =>
          Effect.gen(function*() {
            const fail = yield* next(true)
            const answer = yield* json(`/api/projects/${id}/${path}${fail ? "?fail=action" : ""}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body ?? {}),
            }).pipe(Effect.mapError((error) => new ChangeRefused({ message: error.message })))
            if (!answer.ok) return yield* new ChangeRefused({ message: String(answer.body.message) })
            return answer.body as unknown as Project
          })
        return ProjectApi.of({
          list: (query) =>
            json(`/api/projects?q=${encodeURIComponent(query)}`).pipe(
              Effect.map(({ body }) => body as unknown as ReadonlyArray<ProjectCard>),
              Effect.orDie,
            ),
          find: (id) =>
            Effect.gen(function*() {
              const fail = yield* next(false)
              const answer = yield* json(`/api/projects/${id}${fail ? `?fail=${fail}` : ""}`).pipe(
                Effect.mapError((error) => new ProjectFailure({ presentation: "origin", message: error.message })),
              )
              if (!answer.ok) {
                return yield* new ProjectFailure({
                  presentation: answer.body.presentation === "origin" ? "origin" : "destination",
                  message: String(answer.body.message),
                })
              }
              return answer.body as unknown as Project
            }),
          toggleFavorite: (id) => change(id, "favorite"),
          rename: (id, title) => change(id, "title", { title }),
          notes: (artwork) => Effect.as(Effect.sleep("1.4 seconds"), projectNotes[artwork]),
          members: (artwork) => Effect.as(Effect.sleep("2.4 seconds"), projectMembers[artwork]),
          activity: ({ cache, respond }) =>
            Effect.tryPromise({
              try: async (signal) => {
                const response = await fetch("/api/activity", { cache: cache ?? "default", signal })
                if (!response.ok) throw new Error(`HTTP ${response.status}`)
                respond?.(response)
                return (await response.json()) as Activity
              },
              catch: () => new ActivityUnavailable({ message: "No se pudo cargar la actividad." }),
            }),
        })
      }),
    )
}
