import { Context, Effect, Layer, Option, Ref, Schema, Stream, SubscriptionRef } from "effect"
import { Activity, ActivityUnavailable } from "../app/activity/domain"
import { CatalogUnavailable, ChangeRefused, Project, ProjectCard, ProjectFailure } from "../app/projects/domain"
import type { Artwork, Owner, ProjectId } from "../app/projects/domain"
import { ProjectApi } from "../app/api"
import { SignedIn } from "../app/session"
import type { DemoUser } from "../app/session"

// The demo's implementation of ProjectApi, apart from its contract: the routes (and
// a server that imports them) never bring it along.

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

const projectOwners: Record<Artwork, Owner> = {
  atlas: { name: "Lucía Ferrer", role: "Edición", email: "lucia@estudio.example" },
  orbita: { name: "Ana Ibarra", role: "Dirección", email: "ana@estudio.example" },
  prisma: { name: "Diego Vela", role: "Dirección de arte", email: "diego@estudio.example" },
}

/** What the next request to the server does: the panel's choice. */
export const Scenario = Schema.Literals(["success", "origin", "destination", "action"])
export type Scenario = typeof Scenario.Type

/** While true, Alice's inbox answers only once it is let go: to see her late answer
 * arrive after Bob signed in. */
export class HoldAlice extends Context.Service<HoldAlice, SubscriptionRef.SubscriptionRef<boolean>>()("demo/HoldAlice") {
  static readonly layer = Layer.effect(HoldAlice, SubscriptionRef.make(false))
}

const inboxes: Record<DemoUser, ReadonlyArray<string>> = {
  alice: ["Alice: revisar las pruebas de color de Atlas", "Alice: confirmar la sesión de fotos de Prisma"],
  bob: ["Bob: enviar los créditos de Órbita", "Bob: cerrar el presupuesto de impresión"],
}

/** What the next project load does. The demo's panel sets it; a test sets its own. */
export class NextScenario extends Context.Service<NextScenario, Ref.Ref<Scenario>>()("demo/NextScenario") {
  static readonly layer = Layer.effect(NextScenario, Ref.make<Scenario>("success"))
}


/** Where the API is: the page's own origin in the browser (relative addresses), the
 * request's on a server, which has no page to be relative to. */
export const ApiOrigin = Context.Reference<string>("demo/ApiOrigin", { defaultValue: () => "" })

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

export type ApiTransport = (url: string, init?: RequestInit) => Promise<Response>
export const ApiTransport = Context.Reference<ApiTransport>("demo/ApiTransport", { defaultValue: () => (url, init) => fetch(url, init) })

const askAt = (transport: ApiTransport, url: string, init?: RequestInit) =>
  Effect.tryPromise({
    try: async (signal): Promise<Answer> => {
      const response = await transport(url, { ...init, signal })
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

/** The catalog on the demo's server (backend/projects.ts): what an action changes
 * there is what every later read gets. Notes and members stay in memory. Every
 * answer is decoded with its schema, and what does not decode is a typed failure. */
export const ProjectApiFake: Layer.Layer<ProjectApi, never, NextScenario | SignedIn | HoldAlice> = Layer.effect(
  ProjectApi,
  Effect.gen(function*() {
    const scenario = yield* NextScenario
    const signedIn = yield* SignedIn
    const hold = yield* HoldAlice
    const origin = yield* ApiOrigin
    const transport = yield* ApiTransport
    const ask = (path: string, init?: RequestInit) => askAt(transport, origin + path, init)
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
      find: (id, request) =>
        Effect.gen(function*() {
          const fail = yield* next(false)
          const failure = (refusal: typeof Refusal.Type) =>
            new ProjectFailure({ presentation: refusal.presentation ?? "destination", message: refusal.message })
          const answer = yield* ask(`/api/projects/${id}${fail ? `?fail=${fail}` : ""}`, { cache: request?.cache ?? "default" }).pipe(
            Effect.mapError((error) => new ProjectFailure({ presentation: "origin", message: error.message })),
          )
          const project = yield* decodedAs(Project, failure)(answer)
          // Its headers say how it may be reused: handed over once it is known good.
          request?.respond?.(answer.response)
          return project
        }),
      toggleFavorite: (id) => change(id, "favorite"),
      rename: (id, title) => change(id, "title", { title }),
      inbox: () =>
        Effect.gen(function*() {
          // Who is signed in as the request leaves, as a cookie would say.
          const user = yield* SubscriptionRef.get(signedIn)
          yield* Effect.sleep("600 millis")
          if (user === "alice") yield* Stream.runDrain(Stream.takeWhile(SubscriptionRef.changes(hold), (held) => held))
          return inboxes[user]
        }),
      notes: (artwork) => Effect.as(Effect.sleep("1.4 seconds"), projectNotes[artwork]),
      members: (artwork) => Effect.as(Effect.sleep("2.4 seconds"), projectMembers[artwork]),
      owner: (artwork) => Effect.as(Effect.sleep("400 millis"), projectOwners[artwork]),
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
