import { matchesEtag } from "./etag"
import { Option, Schema } from "effect"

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
export interface Stored {
  id: string
  artwork: "atlas" | "orbita" | "prisma"
  title: string
  discipline: string
  year: number
  summary: string
  favorite: boolean
}

export const initialProjects = (): Array<Stored> => [
  {
    id: "e5696d41-50d9-4ee1-8dfe-44c16eca044d",
    artwork: "atlas",
    title: "Atlas",
    discipline: "Editorial design",
    year: 2025,
    summary:
      "A walking atlas with foldout maps, large type and color-coded routes to help readers find their way between neighborhoods.",
    favorite: false,
  },
  {
    id: "732215c3-80d5-42c1-b515-10842e90b860",
    artwork: "orbita",
    title: "Orbit",
    discipline: "Visual identity",
    year: 2026,
    summary:
      "A visual identity for a film series. Each screening adds a circle to a composition that evolves throughout the season.",
    favorite: false,
  },
  {
    id: "62f6c459-e617-40b8-8506-e77225feae2b",
    artwork: "prisma",
    title: "Prism",
    discipline: "Art direction",
    year: 2024,
    summary:
      "A print series for a collection of glass objects. Folds and translucent layers recreate the way light moves through glass.",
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

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()

export interface Catalog {
  read(): Array<Stored>
  write(projects: Array<Stored>): void
}

export function memoryCatalog(): Catalog {
  let projects = initialProjects()
  return {
    read: () => projects,
    write: (updated) => {
      projects = updated
    },
  }
}

const send = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } })

const delay = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

export async function projectsApi(request: Request, catalog: Catalog): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname === "/api/reset" && request.method === "POST") {
    catalog.write(initialProjects())
    return send(200, { ok: true })
  }
  if (url.pathname === "/api/projects" && request.method === "GET") {
    const query = plain(url.searchParams.get("q") ?? "")
    await delay(300)
    return send(
      200,
      catalog
        .read()
        .filter((project) => plain(project.title).includes(query))
        .map(({ artwork, discipline, id, title }) => ({ id, artwork, title, discipline })),
    )
  }
  const match = url.pathname.match(/^\/api\/projects\/([^/]+)(?:\/(favorite|title))?$/)
  if (!match) return send(404, { message: "Unknown route." })
  const id = match[1]!.toLowerCase()
  const fail = url.searchParams.get("fail")
  const action = match[2]

  if (!action && request.method === "GET") {
    await delay(950)
    const project = catalog.read().find((candidate) => candidate.id === id)
    if (!project || fail === "destination") {
      return send(404, {
        presentation: "destination",
        message: project
          ? `The server returned a 404 for ${project.title}.`
          : "The ID is valid, but no project in the catalog uses it (404).",
      })
    }
    if (fail === "origin") {
      return send(503, {
        presentation: "origin",
        message: `Couldn’t open ${project.title}. Check your connection and try again.`,
      })
    }
    const etag = `"${revisionOf(project)}"`
    const headers = { "cache-control": "private, no-cache", etag }
    return matchesEtag(request.headers.get("if-none-match"), etag)
      ? new Response(null, { status: 304, headers })
      : Response.json(project, { headers })
  }
  if (!action || request.method !== "POST") return send(405, { message: "Method not allowed." })
  const raw = (await request.text()) || "{}"
  const body =
    action === "title" ? Schema.decodeUnknownOption(TitleBody)(raw) : Schema.decodeUnknownOption(FavoriteBody)(raw)
  if (Option.isNone(body)) return send(400, { message: "Invalid request body for this action." })
  await delay(700)
  const projects = catalog.read()
  const project = projects.find((candidate) => candidate.id === id)
  if (!project) return send(404, { message: "Project not found." })
  if (fail === "action") return send(500, { message: "The server rejected the change. We’ve undone it." })
  if (action === "favorite") {
    project.favorite = !project.favorite
  } else {
    const title = "title" in body.value && typeof body.value.title === "string" ? body.value.title.trim() : ""
    if (!title) return send(422, { message: "Enter a project title." })
    project.title = title
  }
  catalog.write(projects)
  return send(200, project)
}
