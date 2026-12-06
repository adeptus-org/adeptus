import { Effect, Layer, Schema } from "effect"
import { Query } from "../router"
import { Artwork, Owner, Project, ProjectApi, ProjectFailure, ProjectId } from "./api"

/**
 * One project, by its id: a query of the router's. Its entries live in the router's
 * store, which shares one fetch among the detail, the editor and their layout, which
 * read it through `Route.query`. No staleTime: the API says how it may be reused
 * (`private, no-cache` with an ETag), so a project is drawn at once from the store and
 * asked again behind it, a 304 when nothing changed. Code outside the
 * router reads the same store: `ProjectById.invalidate({ id })` reaches whatever
 * screen shows it.
 */
export class ProjectById extends Query.Service<ProjectById>()("demo/ProjectById", {
  args: { id: ProjectId },
  success: Project,
  error: ProjectFailure,
}) {
  /** Over the API the app provides: the fake one in the browser, another on a server. */
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ id }, { cache, respond }) => api.find(id, { cache, respond })))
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

/** Who answers for a project, by its artwork: in memory, not HTTP, so it says its own time. */
export class OwnerOf extends Query.Service<OwnerOf>()("demo/OwnerOf", {
  args: { artwork: Artwork },
  success: Owner,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(Effect.map(ProjectApi, (api) => ({ artwork }) => api.owner(artwork)))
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
export const QueriesLive = Layer.mergeAll(ProjectById.layer, NotesOf.layer, MembersOf.layer, OwnerOf.layer, InboxOf.layer)
