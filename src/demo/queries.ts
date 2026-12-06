import { Effect } from "effect"
import { Query } from "effect/ui"
import { Project, ProjectApi, ProjectFailure, ProjectId } from "./api"

/**
 * One project, by its id: a query of effect/ui. Its cache holds it, says how long it
 * is fresh and shares one fetch among the detail, the editor and their layout,
 * which read it through `Route.query`. Code outside the router asks the same cache:
 * `ProjectById.invalidate({ id })` reaches whatever screen shows it.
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
