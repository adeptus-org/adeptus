import { label, type LabelOptions as SdkLabelOptions } from "@ui-sdk/core/label"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Label.make` returns. Parts take it, or a `Label.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type LabelHandle = PrimitiveHandle<typeof label>

const labelParts = createParts(label, {
  root: "label",
})

/**
 * A label for a control.
 *
 * `Root` draws a native `<label>`. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Label } from "@adeptus/ui/label"
 *
 * export const NameLabel = Page.component({
 *   state: () => ({ label: Label.local({ id: "name-label" }) }),
 * }, (_, __, ui) => {
 *   const { label } = ui.state.value
 *   return ui.el("div", {},
 *     label.render({}, () => Label.Root(ui, label, { attrs: { for: "name" } }, "Name")),
 *     ui.el("input", { id: "name", name: "name" }))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Label = {
  /**
   * The `@ui-sdk/core` primitive behind the label: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: label,
  /**
   * Creates a label that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<LabelOptions>) => makePrimitive(label, options),
  /**
   * Creates a label owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<LabelOptions>) => localPrimitive(label, options),
  ...labelParts,
} as const

/**
 * The options of the `label` primitive from `@ui-sdk/core/label`, which
 * `Label.make` and `Label.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type LabelOptions = SdkLabelOptions
