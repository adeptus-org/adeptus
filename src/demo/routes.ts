import { Effect, Schema, SchemaGetter } from "effect"
import { Route } from "../router"
import type { RoutesOf } from "../router"
import { ProjectApi, ProjectId } from "./api"
import { InboxOf, MembersOf, NotesOf, OwnerOf, ProjectById } from "./queries"

const projectParams = Schema.Struct({ id: ProjectId })

/** A section of the project's page that can be open. */
export const ProjectSection = Schema.Literals(["notes", "members"])
export type ProjectSection = typeof ProjectSection.Type

/** Which sections are open, in the URL as `?open=notes,members`: a link keeps them,
 * the server draws them open, and Back and Forward find them as they were left. */
const OpenSections = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(Schema.String), { decode: SchemaGetter.split(), encode: SchemaGetter.transform((open) => open.join(",")) }),
  Schema.decodeTo(Schema.Array(ProjectSection)),
)

/** The project's page under its layout: what "Detalles" shows. */
export const project = Route.define("/projects/:id", {
  id: "project",
  params: projectParams,
  search: Schema.Struct({ open: Schema.optional(OpenSections) }),

  // The project of the address, read from the query (its entry in the store): the detail, the editor
  // and their layout ask the same entry, so they share one fetch. `params` is typed
  // by the route's schema and `{ id }` by the query's `args`; the router infers
  // Project and ProjectFailure from the query. No key, no staleTime and no tags here:
  // they are the query's.
  load: ({ params }) => Route.query(ProjectById, { id: params.id }),

  // What the page's forms send. <form method="post"> with <button name="intent"
  // value="favorite">: the router runs this instead of navigating.
  actions: ({ action }) => ({
    favorite: action({
      // Shown at once; taken back if the server refuses.
      optimistic: ({ data }) => ({ ...data, favorite: !data.favorite }),
      run: ({ params }) => Effect.flatMap(ProjectApi, (api) => api.toggleFavorite(params.id)),
    }),
  }),

  // Not needed to draw the screen: each starts once it is committed and arrives
  // by itself. Each is an entry of its query, shared by any route that reads the same
  // notes, so Back finds them loaded.
  resources: ({ data }) => ({
    notes: Route.query(NotesOf, { artwork: data.artwork }),
    members: Route.query(MembersOf, { artwork: data.artwork }),
  }),

  // The data (with the query's own schema) and both resources are kept in the history
  // entry too: after F5 they are drawn at once from there, and loaded again behind them.
  persist: {
    resources: { notes: Schema.Array(Schema.String), members: Schema.Array(Schema.String) },
  },

  commit: "when-ready",
  // Typed: `error` is a ProjectFailure.
  onLoadError: (error) => error.presentation,
})

/** The edit page under the same layout, reading the same entry of the query. */
export const projectEdit = Route.define("/projects/:id/editar", {
  id: "project-edit",
  params: projectParams,
  load: ({ params }) => Route.query(ProjectById, { id: params.id }),
  persist: {},
  onLoadError: (error) => error.presentation,
  actions: ({ action }) => ({
    rename: action({
      // The form's fields, decoded: a title that is empty never reaches the server.
      input: Schema.Struct({ title: Schema.Trimmed.check(Schema.isNonEmpty()) }),
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: ({ input, params }) => Effect.flatMap(ProjectApi, (api) => api.rename(params.id, input.title)),
      // The title is in every list of projects too: those load again before they show.
      invalidates: () => ["projects"],
    }),
  }),
})

/** What "Responsable" shows, and all that crosses from a server: the project's title
 * and who answers for it. Not the owner's contact, which the API gives too. */
export const ProjectOwner = Schema.Struct({ title: Schema.String, name: Schema.String, role: Schema.String })

/** Who answers for the project: data built from two queries, the owner read from what
 * the project says. Its load says the schema of its output (`Route.output`), so a
 * server draws it and ships only that; the client draws it without loading it again. */
export const projectOwner = Route.define("/projects/:id/responsable", {
  id: "project-owner",
  params: projectParams,
  load: ({ params }) =>
    Route.output(ProjectOwner, Effect.gen(function*() {
      // Joins the layout's read of the project: one fetch for both.
      const project = yield* ProjectById.get({ id: params.id })
      const owner = yield* OwnerOf.get({ artwork: project.artwork })
      return { title: project.title, name: owner.name, role: owner.role }
    }).pipe(
      // Arguments the types already checked: one that does not encode is a bug, not a failure to show.
      Effect.catchTag("InvalidQueryArgs", Effect.die),
    )),
  onLoadError: (error) => error.presentation,
})

/**
 * The project's layout: its head and its tabs, drawn once and kept while the pages
 * under it change. Its data is the project's entry of the query, loaded alongside the
 * page (one fetch for both), and a change to it (the title, on the edit page) reaches
 * the head in place.
 */
export const projectLayout = Route.define("/projects/:id", {
  id: "project-layout",
  params: projectParams,
  load: ({ params }) => Route.query(ProjectById, { id: params.id }),
  onLoadError: (error) => error.presentation,
  children: [project, projectEdit, projectOwner],
})

/** The catalog's query, typed: `/?q=atlas`. Its link is `catalog.href({ search: { q } })`,
 * and `catalog.href()` without it, since `q` is optional. */
const catalogSearch = Schema.Struct({ q: Schema.optional(Schema.String) })

export const catalog = Route.define("/", {
  id: "catalog",
  search: catalogSearch,
  load: ({ search }) => Effect.flatMap(ProjectApi, (api) => api.list(search.q ?? "")),
  // Every list, whatever it was searched for, answers to "projects".
  tags: () => ["projects"],
  staleTime: "10 seconds",
})

export const activity = Route.define("/activity", {
  id: "activity",
  // A real fetch: the browser's HTTP cache answers it when it can, and the
  // response's Cache-Control says how long the router holds it fresh.
  load: ({ cache, respond }) => Effect.flatMap(ProjectApi, (api) => api.activity({ cache, respond })),
  freshness: "http",
  commit: "immediate",
})

/** The inbox of whoever is signed in (the panel switches Alice and Bob). Its query's
 * arguments say nothing of who: the router keeps each session's entries apart. */
export const inbox = Route.define("/inbox", {
  id: "inbox",
  load: () => Route.query(InboxOf, {}),
  commit: "immediate",
})

export const routes = [catalog, projectLayout, activity, inbox] as const
/** Every route, the layout's children included: what the router's screens are typed by. */
export type AppRoute = RoutesOf<(typeof routes)[number]>
