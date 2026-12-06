import { Effect } from "effect"
import { Query } from "../router"
import { Project, ProjectApi, ProjectFailure, ProjectId } from "./api"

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
