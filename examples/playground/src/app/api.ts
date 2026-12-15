import { Context } from "effect"
import type { Effect } from "effect"
import type { Activity, ActivityUnavailable } from "./activity/domain"
import type {
  Artwork,
  CatalogUnavailable,
  ChangeRefused,
  Owner,
  Project,
  ProjectCard,
  ProjectFailure,
  ProjectId,
} from "./projects/domain"

/** The loaders' dependency, declared in their type and provided by a Layer: this
 * module is the contract alone, which the routes import (and a server with them). The
 * demo's implementation, over its HTTP API, is `ProjectApiFake` in `project-api.fake.ts`. */
export class ProjectApi extends Context.Service<
  ProjectApi,
  {
    readonly list: (query: string) => Effect.Effect<ReadonlyArray<ProjectCard>, CatalogUnavailable>
    /** From a real HTTP endpoint, which says in its headers how it may be reused. */
    readonly find: (
      id: ProjectId,
      request?: {
        readonly cache?: RequestCache | undefined
        readonly respond?: ((response: Response) => void) | undefined
      },
    ) => Effect.Effect<Project, ProjectFailure>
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
  }
>()("demo/ProjectApi") {}

/** What the API does: the service's own shape, derived from its tag. */
export type ProjectApiShape = ProjectApi["Service"]
