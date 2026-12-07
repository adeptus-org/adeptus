import { Schema } from "effect"

// The demo's domain: what a project is, as schemas. Everything else (the API's
// contract, the queries, the routes, the views) is typed by these.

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
