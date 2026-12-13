import { Page } from "@adeptus/core/web"
import { DevtoolsStore } from "../Store"
import { InspectedEvent } from "./ElementInspector"
import { TimelineView } from "./TimelineView"

const RunHeader = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ status: store.runStatus }),
  },
  (_props: {}, { store }, ui, { status }) =>
    ui.el(
      "header",
      { class: "popout-bar" },
      ui.el("strong", { class: "brand-name" }, "Headless"),
      ui.el("span", { class: "mono" }, store.controls.runId ?? ""),
      ui.el("span", { class: "meta-txt", role: "status" }, status),
      ui.el("span", { class: "meta-txt", style: "margin-left:auto" }, "Read only"),
    ),
)

/** Share the waterfall and event inspector without mounting any live tab controls. */
export const RunShell = Page.component({ uses: { store: DevtoolsStore } }, (_props: {}, _services, ui) =>
  ui.el(
    "div",
    { class: "sheet popout open" },
    RunHeader(ui, {}),
    ui.el(
      "div",
      { class: "run-layout" },
      TimelineView(ui, {}),
      ui.el("aside", { class: "run-detail" }, InspectedEvent(ui, {})),
    ),
  ),
)
