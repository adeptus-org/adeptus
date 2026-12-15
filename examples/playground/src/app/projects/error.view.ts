import { Cause, Match } from "effect"
import { Page } from "@adeptus/core/web"
import type { ErrorViewProps } from "@adeptus/core/web"
import type { ProjectFailure } from "./domain"
import { errorScreen } from "../ui/template"

export const projectErrorView = Page.screen<ErrorViewProps<ProjectFailure>>(({ error, retry }, ui) =>
  Match.value(error).pipe(
    Match.tag("InvalidRouteParams", () =>
      errorScreen(ui, "Invalid project ID", "Use a valid UUID for the project ID in the URL.", retry),
    ),
    Match.tag("LoadDefect", (defect) =>
      errorScreen(ui, "Project unavailable", `${defect.message} ${Cause.pretty(defect.cause)}`, retry),
    ),
    Match.orElse((other) => errorScreen(ui, "Project unavailable", other.message, retry)),
  ),
)
