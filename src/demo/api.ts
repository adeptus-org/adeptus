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

const projects: ReadonlyArray<Omit<Project, "favorite">> = [
  {
    id: atlasId, artwork: "atlas", title: "Atlas", discipline: "Diseño editorial", year: 2025,
    summary: "Un atlas de recorridos a pie. Mapas plegables, tipografía de gran formato y un código de color para orientarse entre barrios.",
  },
  {
    id: projectId("732215c3-80d5-42c1-b515-10842e90b860"), artwork: "orbita", title: "Órbita", discipline: "Identidad visual", year: 2026,
    summary: "Una identidad flexible para un ciclo de cine. Cada proyección suma un círculo a una composición que cambia a lo largo de la temporada.",
  },
  {
    id: projectId("62f6c459-e617-40b8-8506-e77225feae2b"), artwork: "prisma", title: "Prisma", discipline: "Dirección de arte", year: 2024,
    summary: "Un sistema gráfico para una colección de objetos de vidrio. Los pliegues y las transparencias traducen la luz a formas impresas.",
  },
]

const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()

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

export type Scenario = "success" | "origin" | "destination"

/** What the next project load does. The demo's panel sets it; a test sets its own. */
export class NextScenario extends Context.Service<NextScenario, Ref.Ref<Scenario>>()("demo/NextScenario") {
  static readonly layer = Layer.effect(NextScenario, Ref.make<Scenario>("success"))
}

export interface ProjectApiShape {
  readonly list: (query: string) => Effect.Effect<ReadonlyArray<ProjectCard>>
  readonly find: (id: ProjectId) => Effect.Effect<Project, ProjectFailure>
  readonly toggleFavorite: (id: ProjectId) => Effect.Effect<void>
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
  /** A slow, in-memory catalog, so the deferred commit can be seen. */
  static readonly fake = (delay: string = "950 millis") =>
    Layer.effect(
      ProjectApi,
      Effect.gen(function*() {
        const scenario = yield* NextScenario
        const favorites = new Set<string>()
        const wait = Effect.sleep(delay as `${number} millis`)
        return ProjectApi.of({
          list: (query) =>
            Effect.as(
              Effect.sleep("300 millis"),
              projects
                .filter((project) => plain(project.title).includes(plain(query.trim())))
                .map(({ artwork, discipline, id, title }) => ({ id, artwork, title, discipline })),
            ),
          find: (id) =>
            Effect.gen(function*() {
              const next = yield* Ref.getAndSet(scenario, "success")
              yield* wait
              const project = projects.find((candidate) => candidate.id === id.toLowerCase())
              if (!project || next === "destination") {
                return yield* new ProjectFailure({
                  presentation: "destination",
                  message: project
                    ? `El servidor devolvió 404 al buscar ${project.title}.`
                    : "El identificador es válido, pero ningún proyecto del catálogo lo utiliza (404).",
                })
              }
              if (next === "origin") {
                return yield* new ProjectFailure({
                  presentation: "origin",
                  message: `No se pudo abrir ${project.title}. Comprueba la conexión e inténtalo otra vez.`,
                })
              }
              return { ...project, favorite: favorites.has(project.id) }
            }),
          toggleFavorite: (id) =>
            Effect.sync(() => {
              if (!favorites.delete(id)) favorites.add(id)
            }),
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
