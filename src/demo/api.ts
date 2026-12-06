import { Context, Effect, Schema } from "effect"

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

/** Who answers for a project, as the API gives it: with a contact the page never shows. */
export const Owner = Schema.Struct({ name: Schema.String, role: Schema.String, email: Schema.String })
export type Owner = typeof Owner.Type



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

/** The loaders' dependency, declared in their type and provided by a Layer: this
 * module is the contract alone, which the routes import (and a server with them). The
 * demo's implementation, over its HTTP API, is `ProjectApiFake` in `api.fake.ts`. */
export class ProjectApi extends Context.Service<ProjectApi, {
  readonly list: (query: string) => Effect.Effect<ReadonlyArray<ProjectCard>, CatalogUnavailable>
  /** From a real HTTP endpoint, which says in its headers how it may be reused. */
  readonly find: (id: ProjectId, request?: {
    readonly cache?: RequestCache | undefined
    readonly respond?: ((response: Response) => void) | undefined
  }) => Effect.Effect<Project, ProjectFailure>
  readonly toggleFavorite: (id: ProjectId) => Effect.Effect<Project, ChangeRefused>
  readonly rename: (id: ProjectId, title: string) => Effect.Effect<Project, ChangeRefused>
  readonly notes: (artwork: Artwork) => Effect.Effect<ReadonlyArray<string>>
  readonly members: (artwork: Artwork) => Effect.Effect<ReadonlyArray<string>>
  readonly owner: (artwork: Artwork) => Effect.Effect<Owner>
  /** The inbox of whoever is signed in: nothing in the call says who, as an API that
   * reads its session cookie would. */
  readonly inbox: () => Effect.Effect<ReadonlyArray<string>>
  /** From a real HTTP endpoint, which says in its headers how long it is fresh. */
  readonly activity: (request: {
    readonly cache?: RequestCache | undefined
    readonly respond?: ((response: Response) => void) | undefined
  }) => Effect.Effect<Activity, ActivityUnavailable>
}>()("demo/ProjectApi") {}

/** What the API does: the service's own shape, derived from its tag. */
export type ProjectApiShape = ProjectApi["Service"]
