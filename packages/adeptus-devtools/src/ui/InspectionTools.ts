import { Boolean as Bool, Effect, SubscriptionRef } from "effect"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import { Toolbar } from "@adeptus/ui"
import { drives } from "../Controls"
import type { SelectionShape } from "../Selection"
import type { DevtoolsStoreShape } from "../Store"
import { svgIcon } from "./Icons"

/** Both placements operate on the same two independent tools. A panel that
 * shows a finished run has neither. */
export const inspectionTools = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  selection: SelectionShape,
  picking: boolean,
  xrayActive: boolean,
): Child => {
  const rail = store.mode === "popout"
  const tools = [
    {
      id: "pick",
      label: "Pick",
      icon: "scan",
      active: picking,
      state: selection.picking,
      start: { _tag: "StartPick" },
      stop: { _tag: "StopPick" },
      title: Bool.match(rail, { onTrue: () => "Pick element in app tab", onFalse: () => "Pick element on page" }),
      cancel: "Cancel element picker",
    },
    {
      id: "xray",
      label: "X-Ray",
      icon: "layers",
      active: xrayActive,
      state: selection.xrayActive,
      start: { _tag: "StartXray" },
      stop: { _tag: "StopXray" },
      title: "Show In-App X-Ray & Redraw Heatmap",
      cancel: "Hide In-App X-Ray Overlay",
    },
  ] as const
  return ui.fragment(
    ui.when(rail && drives(store.controls), () =>
      ui.el("div", { class: "rail-sep", "aria-hidden": "true" }),
    ),
    ...tools.map((tool) =>
      ui.when(drives(store.controls), () => {
        const attrs = {
          class: `inspect-tool ${tool.id}`,
          title: Bool.match(tool.active, { onTrue: () => tool.cancel, onFalse: () => tool.title }),
          "aria-pressed": String(tool.active),
          "aria-label": tool.label,
          on: {
            click: () =>
              Effect.gen(function* () {
                const active = yield* SubscriptionRef.updateAndGet(tool.state, Bool.not)
                store.controls.command(active ? tool.start : tool.stop)
              }),
          },
        }
        return Bool.match(rail, {
          onTrue: () =>
            ui.el(
              "button",
              { ...attrs, type: "button", class: `rail-btn ${attrs.class}` },
              svgIcon(ui, tool.icon, 19),
              ui.el("span", {}, tool.label),
            ),
          onFalse: () =>
            Toolbar.Button(
              ui,
              store.topToolbar,
              {
                slotProps: { id: tool.id },
                attrs: { ...attrs, class: `icon-btn ${attrs.class}` },
              },
              svgIcon(ui, tool.icon, 17),
            ),
        })
      }),
    ),
  )
}
