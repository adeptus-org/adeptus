import { tooltipArrow, tooltipShortcut } from "@ui-sdk/core/renderer"
import { tooltip, type TooltipOptions as SdkTooltipOptions } from "@ui-sdk/core/tooltip"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Tooltip.make` returns. Parts take it, or a `Tooltip.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TooltipHandle = PrimitiveHandle<typeof tooltip>

const parts = createParts(tooltip, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" }, feature: tooltipArrow },
  shortcut: { tag: "kbd", feature: tooltipShortcut },
})

/**
 * A short description shown while its trigger is hovered or focused.
 *
 * Follows the WAI-ARIA tooltip pattern from `@ui-sdk/core`: `Content` has `role="tooltip"` and
 * describes `Trigger` through `aria-describedby`. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Tooltip } from "@adeptus/ui/tooltip"
 *
 * export const CopyLink = Page.component({
 *   state: () => ({ open: false, tip: Tooltip.local({ id: "copy-link" }) }),
 * }, (_, __, ui) => {
 *   const { open, tip } = ui.state.value
 *   return tip.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("span", {},
 *     Tooltip.Trigger(ui, tip, { attrs: { "aria-label": "Copy link" } }, "⧉"),
 *     Tooltip.Content(ui, tip, {}, "Copy link")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Tooltip = {
  /**
   * The `@ui-sdk/core` primitive behind the tooltip: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: tooltip,
  /**
   * Creates a tooltip that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TooltipOptions>) => makePrimitive(tooltip, options),
  /**
   * Creates a tooltip owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TooltipOptions>) => localPrimitive(tooltip, options),
  ...parts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Arrow: parts.Arrow,
  /** @since 0.2.0 */
  Shortcut: parts.Shortcut,
} as const

/**
 * The options of the `tooltip` primitive from `@ui-sdk/core/tooltip`, which
 * `Tooltip.make` and `Tooltip.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TooltipOptions = SdkTooltipOptions
