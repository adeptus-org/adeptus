import { separator, type SeparatorOptions as SdkSeparatorOptions } from "@ui-sdk/core/separator"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Separator.make` returns. Parts take it, or a `Separator.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SeparatorHandle = PrimitiveHandle<typeof separator>

const separatorParts = createParts(separator, {
  root: "div",
})

/**
 * A line that separates content.
 *
 * Follows the WAI-ARIA separator role from `@ui-sdk/core`: `Root` has `role="separator"` and
 * `aria-orientation`. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Separator } from "@adeptus/ui/separator"
 *
 * export const Sections = Page.component({
 *   state: () => ({ rule: Separator.local({ id: "sections-rule" }) }),
 * }, (_, __, ui) => {
 *   const { rule } = ui.state.value
 *   return ui.el("div", {},
 *     ui.el("p", {}, "Profile"),
 *     rule.render({}, () => Separator.Root(ui, rule)),
 *     ui.el("p", {}, "Billing"))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Separator = {
  /**
   * The `@ui-sdk/core` primitive behind the separator: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: separator,
  /**
   * Creates a separator that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<SeparatorOptions>) => makePrimitive(separator, options),
  /**
   * Creates a separator owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<SeparatorOptions>) => localPrimitive(separator, options),
  ...separatorParts,
} as const

/**
 * The options of the `separator` primitive from `@ui-sdk/core/separator`, which
 * `Separator.make` and `Separator.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type SeparatorOptions = SdkSeparatorOptions
