import { Effect, Ref, Schema, SchemaGetter } from "effect"
import { FormAction, Route } from "@adeptus/core"
import { ChangeRefused, Project, ProjectId } from "./domain"
import { MembersOf, NotesOf, ProjectById, ProjectWithOwner } from "./queries"
import { NextScenario } from "../scenario"
import { ProjectApi } from "../api"
import { projectsTag } from "../catalog/queries"

const projectParams = Schema.Struct({ id: ProjectId })

/** A section of the project's page that can be open. */
export const ProjectSection = Schema.Literals(["notes", "members"])
export type ProjectSection = typeof ProjectSection.Type

/** Which sections are open, in the URL as `?open=notes,members`: a link keeps them,
 * the server draws them open, and Back and Forward find them as they were left. */
const OpenSections = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(Schema.String), {
    decode: SchemaGetter.split(),
    encode: SchemaGetter.transform((open) => open.join(",")),
  }),
  Schema.decodeTo(Schema.Array(ProjectSection)),
)

/** The project's page under its layout: what "Details" shows. */
export const project = Route.define({
  id: "project",
  params: projectParams,
  search: Schema.Struct({ open: Schema.optional(OpenSections) }),

  // The project of the address, read from the query (its entry in the store): the detail, the editor
  // and their layout ask the same entry, so they share one fetch. `params` is typed
  // by the route's schema and `{ id }` by the query's `args`; the router infers
  // Project and ProjectFailure from the query. No key, no staleTime and no tags here:
  // they are the query's.
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),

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

  // The data and both resources are kept in the history entry too, each with its own
  // query's schema: after F5 they are drawn at once from there, and loaded again behind them.
  persist: true,

  commit: "when-ready",
  // Typed: `error` is a ProjectFailure.
  onLoadError: (error) => error.presentation,
})

/** Native and enhanced submissions share the same contract. */
export const renameForm = FormAction.define({
  input: Schema.Struct({ title: Schema.Trim.check(Schema.isNonEmpty()) }),
  success: Project,
  error: ChangeRefused,
})

/** The edit page under the same layout, reading the same entry of the query. */
export const projectEdit = Route.define({
  id: "project-edit",
  params: projectParams,
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
  persist: true,
  onLoadError: (error) => error.presentation,
  actions: ({ action }) => ({
    rename: action({
      // The form's fields, decoded: a title that is empty never reaches the server.
      ...renameForm,
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      // Only the panel's deliberate failure uses the simulated client transport.
      run: (at) =>
        Effect.gen(function* () {
          const scenario = yield* NextScenario
          if ((yield* Ref.get(scenario)) === "action") {
            return yield* (yield* ProjectApi).rename(at.params.id, at.input.title)
          }
          return yield* renameForm.run(at)
        }),
      // The title is in every list of projects too: those load again before they show.
      invalidates: () => [projectsTag],
    }),
  }),
})

/** Who answers for the project: read from a query built from two others. A server
 * draws it and ships only its `success`; the client draws it without loading it again. */
export const projectOwner = Route.define({
  id: "project-owner",
  params: projectParams,
  query: ({ params }) => Route.query(ProjectWithOwner, { id: params.id }),
  onLoadError: (error) => error.presentation,
})

/**
 * The project's layout: its head and its tabs, drawn once and kept while the pages
 * under it change. Its data is the project's entry of the query, loaded alongside the
 * page (one fetch for both), and a change to it (the title, on the edit page) reaches
 * the head in place.
 */
export const projectLayout = Route.define({
  id: "project-layout",
  params: projectParams,
  query: ({ params }) => Route.query(ProjectById, { id: params.id }),
  onLoadError: (error) => error.presentation,
})
