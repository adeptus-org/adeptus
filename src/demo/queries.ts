import { Effect, Layer, Schema } from "effect"
import { Query } from "../router"
import { Artwork, Project, ProjectApi, ProjectFailure, ProjectId } from "./api"

/**
 * One project, by its id: a query of the router's. Its entries live in the router's
 * store, which says how long one is fresh and shares one fetch among the detail, the
 * editor and their layout, which read it through `Route.query`. Code outside the
 * router reads the same store: `ProjectById.invalidate({ id })` reaches whatever
 * screen shows it.
 */
export class ProjectById extends Query.Service<ProjectById>()("demo/ProjectById", {
  args: { id: ProjectId },
  success: Project,
  error: ProjectFailure,
  staleTime: "20 seconds",
}) {
  /** Over the API the app provides: the fake one in the browser, another on a server. */
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ id }) => api.find(id)))
}

/** A project's notes, by its artwork: a resource of the detail, as an entry of its own
 * that any route reading the same notes shares. */
export class NotesOf extends Query.Service<NotesOf>()("demo/NotesOf", {
  args: { artwork: Artwork },
  success: Schema.Array(Schema.String),
  staleTime: "20 seconds",
}) {
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ artwork }) => api.notes(artwork)))
}

/** A project's team, by its artwork. */
export class MembersOf extends Query.Service<MembersOf>()("demo/MembersOf", {
  args: { artwork: Artwork },
  success: Schema.Array(Schema.String),
  staleTime: "20 seconds",
}) {
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ artwork }) => api.members(artwork)))
}

/** The inbox of whoever is signed in. Its arguments say nothing of who: the router
 * keeps each session's entries apart (Session), so Bob never reads Alice's. */
export class InboxOf extends Query.Service<InboxOf>()("demo/InboxOf", {
  success: Schema.Array(Schema.String),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => () => api.inbox()))
}

/** Every query of the demo, over the API. */
export const QueriesLive = Layer.mergeAll(ProjectById.layer, NotesOf.layer, MembersOf.layer, InboxOf.layer)
