import { Boolean as Bool, Effect, Option, SubscriptionRef } from "effect"
import type { Child, TemplateUI } from "effect-router/renderer/template"
import { Toolbar } from "effect-router-ui"
import type { DevtoolsStoreShape } from "../Store"
import { svgIcon } from "./Icons"

/** Both placements operate on the same two independent tools. A missing
 * control hides only that tool (e.g. a host supporting X-Ray alone). */
export const inspectionTools = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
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
      state: store.picking,
      run: store.controls.togglePick,
      title: Bool.match(rail, { onTrue: () => "Pick element in app tab", onFalse: () => "Pick element on page" }),
      cancel: "Cancel element picker",
    },
    {
      id: "xray",
      label: "X-Ray",
      icon: "layers",
      active: xrayActive,
      state: store.xrayActive,
      run: store.controls.toggleXray,
      title: "Show In-App X-Ray & Redraw Heatmap",
      cancel: "Hide In-App X-Ray Overlay",
    },
  ] as const
  return ui.fragment(
    ui.when(rail && tools.some((tool) => tool.run !== undefined), () =>
      ui.el("div", { class: "rail-sep", "aria-hidden": "true" }),
    ),
    ...tools.map((tool) =>
      ui.option(Option.fromUndefinedOr(tool.run), (run) => {
        const attrs = {
          class: `inspect-tool ${tool.id}`,
          title: Bool.match(tool.active, { onTrue: () => tool.cancel, onFalse: () => tool.title }),
          "aria-pressed": String(tool.active),
          "aria-label": tool.label,
          on: {
            click: () =>
              Effect.gen(function* () {
                run(yield* SubscriptionRef.updateAndGet(tool.state, Bool.not))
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
