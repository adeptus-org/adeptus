import { Option, Schema } from "effect"
import type { Connect } from "vite"

/**
 * The demo's project API, served by Vite: the catalog lives here, on the server,
 * so a change made through an action is what every later read gets, the catalog's
 * list included. It answers as slowly as a real one, so the router's waiting shows.
 *
 * GET  /api/projects?q=            the list
 * GET  /api/projects/:id?fail=     one project (fail=origin|destination to simulate):
 *                                  private, no-cache, with an ETag of its revision, and a
 *                                  304 with no body when the client's is current
 * POST /api/projects/:id/favorite  toggles it            (?fail=action to refuse)
 * POST /api/projects/:id/title     { title }             (?fail=action to refuse)
 * POST /api/reset                  back to the start, for the tests
 */
interface Stored {
  id: string
  artwork: "atlas" | "orbita" | "prisma"
  title: string
  discipline: string
  year: number
  summary: string
  favorite: boolean
}

const initial = (): Array<Stored> => [
  {
    id: "e5696d41-50d9-4ee1-8dfe-44c16eca044d", artwork: "atlas", title: "Atlas", discipline: "Diseño editorial", year: 2025,
    summary: "Un atlas de recorridos a pie. Mapas plegables, tipografía de gran formato y un código de color para orientarse entre barrios.",
    favorite: false,
  },
  {
    id: "732215c3-80d5-42c1-b515-10842e90b860", artwork: "orbita", title: "Órbita", discipline: "Identidad visual", year: 2026,
    summary: "Una identidad flexible para un ciclo de cine. Cada proyección suma un círculo a una composición que cambia a lo largo de la temporada.",
    favorite: false,
  },
  {
    id: "62f6c459-e617-40b8-8506-e77225feae2b", artwork: "prisma", title: "Prisma", discipline: "Dirección de arte", year: 2024,
    summary: "Un sistema gráfico para una colección de objetos de vidrio. Los pliegues y las transparencias traducen la luz a formas impresas.",
    favorite: false,
  },
]

/** What each change's body must be, decoded from its JSON text: anything else
 * (not JSON, `null`, a title that is not a string) is refused with a 400. */
const FavoriteBody = Schema.fromJsonString(Schema.Struct({}))
const TitleBody = Schema.fromJsonString(Schema.Struct({ title: Schema.String }))

/** A project's revision: a hash of what it is, so any change to it is a new one. */
const revisionOf = (project: Stored) => {
  let hash = 0
  for (const char of JSON.stringify(project)) hash = (Math.imul(31, hash) + char.charCodeAt(0)) | 0
  return (hash >>> 0).toString(36)
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()

export function projectsApi(): Connect.NextHandleFunction {
  let projects = initial()
  const later = (ms: number, act: () => void) => setTimeout(act, ms)

  return (request, response, next) => {
    const url = new URL(request.url ?? "/", "http://localhost")
    const send = (status: number, body: unknown) => {
      response.statusCode = status
      response.setHeader("content-type", "application/json")
      response.setHeader("cache-control", "no-store")
      response.end(JSON.stringify(body))
    }
    const readBody = <A>(schema: Schema.Codec<A, string>, then: (body: A) => void) => {
      let raw = ""
      request.on("data", (chunk: Buffer) => (raw += chunk.toString()))
      request.on("end", () => {
        const body = Schema.decodeUnknownOption(schema)(raw || "{}")
        if (Option.isNone(body)) return send(400, { message: "El cuerpo no es lo que este cambio espera." })
        then(body.value)
      })
    }

    if (url.pathname === "/api/reset" && request.method === "POST") {
      projects = initial()
      return send(200, { ok: true })
    }
    if (url.pathname === "/api/projects" && request.method === "GET") {
      const query = plain(url.searchParams.get("q") ?? "")
      const list = projects.filter((project) => plain(project.title).includes(query))
        .map(({ artwork, discipline, id, title }) => ({ id, artwork, title, discipline }))
      return later(300, () => send(200, list))
    }
    const match = url.pathname.match(/^\/api\/projects\/([^/]+)(?:\/(favorite|title))?$/)
    if (!match) return next()
    const project = projects.find((candidate) => candidate.id === match[1]!.toLowerCase())
    const fail = url.searchParams.get("fail")

    if (!match[2] && request.method === "GET") {
      return later(950, () => {
        if (!project || fail === "destination") {
          return send(404, {
            presentation: "destination",
            message: project
              ? `El servidor devolvió 404 al buscar ${project.title}.`
              : "El identificador es válido, pero ningún proyecto del catálogo lo utiliza (404).",
          })
        }
        if (fail === "origin") {
          return send(503, {
            presentation: "origin",
            message: `No se pudo abrir ${project.title}. Comprueba la conexión e inténtalo otra vez.`,
          })
        }
        // Kept by the browser, and asked again on every read: a 304 when nothing changed,
        // whoever changed it (an action, or anything else that writes the catalog).
        const etag = `"${revisionOf(project)}"`
        response.setHeader("cache-control", "private, no-cache")
        response.setHeader("etag", etag)
        if (request.headers["if-none-match"] === etag) {
          response.statusCode = 304
          return response.end()
        }
        response.statusCode = 200
        response.setHeader("content-type", "application/json")
        response.end(JSON.stringify(project))
      })
    }
    const change = (act: (project: Stored) => string | null) =>
      later(700, () => {
        if (!project) return send(404, { message: "Ese proyecto no existe." })
        if (fail === "action") return send(500, { message: "El servidor rechazó el cambio. Se deshizo." })
        const refused = act(project)
        if (refused) return send(422, { message: refused })
        send(200, project)
      })
    if (match[2] === "favorite" && request.method === "POST") {
      return readBody(FavoriteBody, () =>
        change((project) => {
          project.favorite = !project.favorite
          return null
        }))
    }
    if (match[2] === "title" && request.method === "POST") {
      return readBody(TitleBody, (body) =>
        change((project) => {
          const title = body.title.trim()
          if (!title) return "El título no puede estar vacío."
          project.title = title
          return null
        }))
    }
    next()
  }
}
