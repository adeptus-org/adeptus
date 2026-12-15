import { collapsible, type CollapsibleOptions as SdkCollapsibleOptions } from "@ui-sdk/core/collapsible"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Collapsible.make` returns. Parts take it, or a `Collapsible.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CollapsibleHandle = PrimitiveHandle<typeof collapsible>

const collapsibleParts = createParts(collapsible, {
  root: "div",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  panel: "div",
})

/**
 * A panel that its trigger shows and hides.
 *
 * Follows the WAI-ARIA disclosure pattern from `@ui-sdk/core`: `Trigger` is a button with
 * `aria-expanded`, and `Panel` is hidden while it is closed. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Collapsible } from "@adeptus/ui/collapsible"
 *
 * export const Details = Page.component({
 *   state: () => ({ open: false, more: Collapsible.local({ id: "details" }) }),
 * }, (_, __, ui) => {
 *   const { open, more } = ui.state.value
 *   return more.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => Collapsible.Root(ui, more, {},
 *     Collapsible.Trigger(ui, more, {}, "Show details"),
 *     Collapsible.Panel(ui, more, {}, "Shipped from Lisbon on Monday.")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Collapsible = {
  /**
   * The `@ui-sdk/core` primitive behind the collapsible: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: collapsible,
  /**
   * Creates a collapsible that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<CollapsibleOptions>) => makePrimitive(collapsible, options),
  /**
   * Creates a collapsible owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<CollapsibleOptions>) => localPrimitive(collapsible, options),
  ...collapsibleParts,
} as const

/**
 * The options of the `collapsible` primitive from `@ui-sdk/core/collapsible`, which
 * `Collapsible.make` and `Collapsible.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CollapsibleOptions = SdkCollapsibleOptions
