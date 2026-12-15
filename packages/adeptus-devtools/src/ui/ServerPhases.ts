import type { Journal } from "@adeptus/core"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import { spanPosition } from "../TimelineTiming"
import { serverMillis } from "../TraceLabels"

type Report = NonNullable<typeof Journal.ActionRun.Type.server>
type Phase = Report["phases"][number]["phase"]

const labels: Record<Phase, string> = {
  services: "Request services",
  match: "Route match",
  body: "Read form",
  guard: "Route guards",
  validation: "Input validation",
  handler: "Action handler",
  encode: "Response encoding",
  release: "Resource release",
  service: "Service call",
  database: "Database",
  external: "External call",
}

/** Server phases have their own elapsed clock. Keep nested work on its own
 * track and never add it to the handler or the browser's measured time. */
export const serverPhases = (ui: TemplateUI, { totalMs, phases }: Report): Child =>
  ui.el(
    "section",
    { class: "server-phases", "aria-label": "Server timing" },
    ui.el(
      "div",
      { class: "server-heading" },
      ui.el("strong", {}, "Server timing"),
      ui.el("span", { class: "server-time" }, serverMillis(totalMs)),
    ),
    ui.el("p", { class: "measurement-scope" }, "Times start at the server. Overlapping work counts once in the total."),
    ...phases.map(({ phase, startMs, durationMs }) => {
      const { left, width } = spanPosition(startMs, durationMs, totalMs)
      const start = `Starts at +${serverMillis(startMs)}`
      return ui.el(
        "div",
        {
          class: "server-phase",
          "data-phase": phase,
          title: `${labels[phase]} · ${start} · ${serverMillis(durationMs)}`,
        },
        ui.el("span", { class: "server-name" }, labels[phase]),
        ui.el(
          "span",
          { class: "server-track", role: "img", "aria-label": start },
          ui.el("span", { class: "server-mark", style: `left:${left}%;width:${width}%` }),
        ),
        ui.el("span", { class: "server-time" }, serverMillis(durationMs)),
      )
    }),
  )
