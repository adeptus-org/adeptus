import type { Connect } from "vite"

/**
 * The demo's project API, served by Vite: the catalog lives here, on the server,
 * so a change made through an action is what every later read gets, the catalog's
 * list included. It answers as slowly as a real one, so the router's waiting shows.
 *
 * GET  /api/projects?q=            the list
 * GET  /api/projects/:id?fail=     one project (fail=origin|destination to simulate)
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
    const readBody = (then: (body: Record<string, unknown>) => void) => {
      let raw = ""
      request.on("data", (chunk: Buffer) => (raw += chunk.toString()))
      request.on("end", () => {
        try {
          then(raw ? JSON.parse(raw) : {})
        } catch {
          send(400, { message: "El cuerpo no es JSON." })
        }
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
        send(200, project)
      })
    }
    if (match[2] && request.method === "POST") {
      return readBody((body) =>
        later(700, () => {
          if (!project) return send(404, { message: "Ese proyecto no existe." })
          if (fail === "action") return send(500, { message: "El servidor rechazó el cambio. Se deshizo." })
          if (match[2] === "favorite") project.favorite = !project.favorite
          else {
            const title = typeof body.title === "string" ? body.title.trim() : ""
            if (!title) return send(422, { message: "El título no puede estar vacío." })
            project.title = title
          }
          send(200, project)
        })
      )
    }
    next()
  }
}
