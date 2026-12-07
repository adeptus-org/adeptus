import { Effect, Schema } from "effect"
import { Query } from "../../../router"
import { Artwork, Owner, Project, ProjectFailure, ProjectId } from "./domain"
import { ProjectApi } from "../api"

/**
 * One project, by its id: a query of the router's. Its entries live in the router's
 * store, which shares one fetch among the detail, the editor and their layout, which
 * read it through `Route.query`. No staleTime: the API says how it may be reused
 * (`private, no-cache` with an ETag), so a project is drawn at once from the store and
 * asked again behind it, a 304 when nothing changed. Code outside the
 * router reads the same store: `ProjectById.invalidate({ id })` reaches whatever
 * screen shows it.
 */
export const ProjectById = Query.define("demo/ProjectById", {
  args: { id: ProjectId },
  success: Project,
  error: ProjectFailure,
  // Over the API the app provides: the fake one in the browser, another on a server.
  // `cache` and `respond` reach it, for the HTTP revalidation.
  fetch: ({ id }, { cache, respond }) => Effect.flatMap(ProjectApi, (api) => api.find(id, { cache, respond })),
})

/** A project's notes, by its artwork: a resource of the detail, as an entry of its own
 * that any route reading the same notes shares. */
export const NotesOf = Query.define("demo/NotesOf", {
  args: { artwork: Artwork },
  success: Schema.Array(Schema.String),
  staleTime: "20 seconds",
  fetch: ({ artwork }) => Effect.flatMap(ProjectApi, (api) => api.notes(artwork)),
})

/** A project's team, by its artwork. */
export const MembersOf = Query.define("demo/MembersOf", {
  args: { artwork: Artwork },
  success: Schema.Array(Schema.String),
  staleTime: "20 seconds",
  fetch: ({ artwork }) => Effect.flatMap(ProjectApi, (api) => api.members(artwork)),
})

/** Who answers for a project, by its artwork: in memory, not HTTP, so it says its own time. */
export const OwnerOf = Query.define("demo/OwnerOf", {
  args: { artwork: Artwork },
  success: Owner,
  staleTime: "1 minute",
  fetch: ({ artwork }) => Effect.flatMap(ProjectApi, (api) => api.owner(artwork)),
})

/** What "Responsable" shows, and all that crosses from a server: the project's title
 * and who answers for it. Not the owner's contact, which the API gives too. */
export const ProjectOwner = Schema.Struct({ title: Schema.String, name: Schema.String, role: Schema.String })

/** Who answers for a project: a query built from two others, the owner read from what
 * the project says. The store knows what each entry was built from, so a change to the
 * project or its owner reaches it; and a server ships only its own `success`. */
export const ProjectWithOwner = Query.define("demo/ProjectWithOwner", {
  args: { id: ProjectId },
  success: ProjectOwner,
  error: ProjectFailure,
  staleTime: "1 minute",
  fetch: ({ id }) =>
    Effect.gen(function*() {
      // Joins the layout's read of the project: one fetch for both.
      const project = yield* ProjectById.get({ id })
      const owner = yield* OwnerOf.get({ artwork: project.artwork })
      return { title: project.title, name: owner.name, role: owner.role }
    }).pipe(
      // Arguments the types already checked: one that does not encode is a bug.
      Effect.catchTag("InvalidQueryArgs", Effect.die),
    ),
})
