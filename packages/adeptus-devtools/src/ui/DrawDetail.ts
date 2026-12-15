import { Option } from "effect"
import type { Journal } from "@adeptus/core"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import { measurementFields, measurementScope } from "../Measurements"
import { svgIcon } from "./Icons"

type RenderEvent = Extract<Journal.RouterEvent, { readonly _tag: "RenderPhaseRecorded" }>

const counters = [
  ["patches", "Elements visited"],
  ["mutations", "Mutation records"],
  ["listenerChanges", "Listener changes"],
  ["refChanges", "Ref changes"],
] as const

const displayed = new Set(["phase", "plan", "cause", ...counters.map(([, label]) => label.toLowerCase())])

export const drawDetail = (ui: TemplateUI, event: RenderEvent): Child => {
  const context = measurementFields(event).filter(([key]) => !displayed.has(key))
  return ui.fragment(
    ui.el(
      "div",
      { class: "draw-eyebrow" },
      svgIcon(ui, "layers", 14),
      "DOM PATCH",
      ui.option(Option.fromUndefinedOr(event.plan), (plan) => ui.el("span", { class: "draw-plan" }, plan)),
    ),
    ui.el(
      "div",
      { class: "draw-heading" },
      ui.el("span", { class: "draw-route" }, event.label),
      ui.el("span", { class: "draw-duration" }, `${event.millis}ms`),
    ),
    ui.option(Option.fromUndefinedOr(event.cause), (cause) => ui.el("div", { class: "draw-cause" }, cause)),
    ui.el(
      "div",
      { class: "draw-metrics" },
      ...counters.map(([key, label]) =>
        ui.el(
          "div",
          { class: "draw-metric" },
          ui.el("span", { class: "draw-value" }, event[key] ?? "—"),
          ui.el("span", { class: "draw-label" }, label),
        ),
      ),
    ),
    ui.el("div", { class: "draw-context" }, "Context"),
    ui.el(
      "div",
      { class: "kv-grid" },
      ...context.flatMap(([key, value]) => [
        ui.el("span", { class: "kv-k" }, key),
        ui.el("span", { class: "kv-v" }, value),
      ]),
    ),
    ui.option(Option.fromUndefinedOr(measurementScope(event)), (scope) =>
      ui.el("p", { class: "measurement-scope" }, scope),
    ),
  )
}
