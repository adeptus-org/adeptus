import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { ProjectApi } from "../api"
import { projectEdit, renameForm } from "./routes"

// This route uses a custom optimistic action, so pass its form contract explicitly.
export default [
  ServerActions.bind(
    projectEdit,
    "rename",
    renameForm,
    ({ params, input }) =>
      ServerActions.measure(
        "service",
        Effect.flatMap(ProjectApi, (api) => api.rename(params.id, input.title)),
      ),
    { fields: ["title"] },
  ),
]
