import { Context, Effect, Layer, Option, Ref, Schema } from "effect"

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

/** The catalog's list could not be had: the server was not reached, answered with an
 * error, or answered with something that is not a list of projects. */
export class CatalogUnavailable extends Schema.TaggedError<CatalogUnavailable>()("CatalogUnavailable", {
  message: Schema.String,
}) {}

export type Scenario = "success" | "origin" | "destination" | "action"

/** What the next project load does. The demo's panel sets it; a test sets its own. */
export class NextScenario extends Context.Service<NextScenario, Ref.Ref<Scenario>>()("demo/NextScenario") {
  static readonly layer = Layer.effect(NextScenario, Ref.make<Scenario>("success"))
}

export const ActivityItem = Schema.Struct({
  when: Schema.String,
  what: Schema.String,
})
export type ActivityItem = typeof ActivityItem.Type

export const Activity = Schema.Struct({
  generatedAt: Schema.String,
  items: Schema.Array(ActivityItem),
})
export type Activity = typeof Activity.Type

export class ActivityUnavailable extends Schema.TaggedError<ActivityUnavailable>()("ActivityUnavailable", {
  message: Schema.String,
}) {}

export interface ProjectApiShape {
  readonly list: (query: string) => Effect.Effect<ReadonlyArray<ProjectCard>, CatalogUnavailable>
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

// The wire --------------------------------------------------------------------

/** What the server answered: its status, and its body as JSON, still unknown. */
interface Answer {
  readonly ok: boolean
  readonly status: number
  readonly response: Response
  readonly body: unknown
}

/** The server was not reached, or its body was not JSON. */
class Unreached extends Schema.TaggedError<Unreached>()("Unreached", { message: Schema.String }) {}

/** What the server says when it refuses: a message, and for a project, where to show it. */
const Refusal = Schema.Struct({
  message: Schema.String,
  presentation: Schema.optionalKey(Schema.Literals(["origin", "destination"])),
})

const UNREACHED = "No se pudo contactar con el servidor."

const ask = (url: string, init?: RequestInit) =>
  Effect.tryPromise({
    try: async (signal): Promise<Answer> => {
      const response = await fetch(url, { ...init, signal })
      // A 304 has no body: the browser hands over the cached one with a 200.
      const body: unknown = response.status === 204 ? null : await response.json()
      return { ok: response.ok, status: response.status, response, body }
    },
    catch: () => new Unreached({ message: UNREACHED }),
  })

/** The body of an answer that is ok, decoded with its schema; a refusal's message
 * otherwise. Either way a failure is `onFailure`'s, in E: never a defect. */
const decodedAs = <A, E>(schema: Schema.Codec<A, unknown>, onFailure: (refusal: typeof Refusal.Type) => E) =>
(answer: Answer): Effect.Effect<A, E> => {
  if (!answer.ok) {
    const refusal = Schema.decodeUnknownOption(Refusal)(answer.body)
    return Effect.fail(onFailure(Option.getOrElse(refusal, () => ({ message: `El servidor respondió ${answer.status}.` }))))
  }
  return Schema.decodeUnknownEffect(schema)(answer.body).pipe(
    Effect.mapError(() => onFailure({ message: "El servidor respondió algo que no se esperaba." })),
  )
}

/** The loaders' dependency, declared in their type and provided by a Layer. */
export class ProjectApi extends Context.Service<ProjectApi, ProjectApiShape>()("demo/ProjectApi") {
  /** The catalog on the demo's server (server/projects.ts): what an action changes
   * there is what every later read gets. Notes and members stay in memory. Every
   * answer is decoded with its schema, and what does not decode is a typed failure. */
  static readonly fake = () =>
    Layer.effect(
      ProjectApi,
      Effect.gen(function*() {
        const scenario = yield* NextScenario
        // A scenario other than success is spent by the call it is meant for.
        const next = (forAction: boolean) =>
          Ref.modify(scenario, (now) =>
            (now === "action") === forAction && now !== "success" ? [now, "success" as const] : [null, now]
          )
        const refused = (refusal: { readonly message: string }) => new ChangeRefused({ message: refusal.message })
        const change = (id: ProjectId, path: string, body?: unknown) =>
          Effect.gen(function*() {
            const fail = yield* next(true)
            const answer = yield* ask(`/api/projects/${id}/${path}${fail ? "?fail=action" : ""}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body ?? {}),
            }).pipe(Effect.mapError(refused))
            return yield* decodedAs(Project, refused)(answer)
          })
        return ProjectApi.of({
          list: (query) => {
            const unavailable = (refusal: { readonly message: string }) => new CatalogUnavailable({ message: refusal.message })
            return ask(`/api/projects?q=${encodeURIComponent(query)}`).pipe(
              Effect.mapError(unavailable),
              Effect.flatMap(decodedAs(Schema.Array(ProjectCard), unavailable)),
            )
          },
          find: (id) =>
            Effect.gen(function*() {
              const fail = yield* next(false)
              const failure = (refusal: typeof Refusal.Type) =>
                new ProjectFailure({ presentation: refusal.presentation ?? "destination", message: refusal.message })
              const answer = yield* ask(`/api/projects/${id}${fail ? `?fail=${fail}` : ""}`).pipe(
                Effect.mapError((error) => new ProjectFailure({ presentation: "origin", message: error.message })),
              )
              return yield* decodedAs(Project, failure)(answer)
            }),
          toggleFavorite: (id) => change(id, "favorite"),
          rename: (id, title) => change(id, "title", { title }),
          notes: (artwork) => Effect.as(Effect.sleep("1.4 seconds"), projectNotes[artwork]),
          members: (artwork) => Effect.as(Effect.sleep("2.4 seconds"), projectMembers[artwork]),
          activity: ({ cache, respond }) => {
            const unavailable = () => new ActivityUnavailable({ message: "No se pudo cargar la actividad." })
            return ask("/api/activity", { cache: cache ?? "default" }).pipe(
              Effect.mapError(unavailable),
              // Its headers say how long it is fresh: handed over once it is known good.
              Effect.flatMap((answer) =>
                Effect.tap(decodedAs(Activity, unavailable)(answer), () => Effect.sync(() => respond?.(answer.response)))
              ),
            )
          },
        })
      }),
    )
}
