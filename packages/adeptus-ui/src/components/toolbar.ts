import { toolbar, type ToolbarOptions as SdkToolbarOptions } from "@ui-sdk/core/toolbar"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Toolbar.make` returns. Parts take it, or a `Toolbar.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToolbarHandle = PrimitiveHandle<typeof toolbar>

const toolbarParts = createParts(toolbar, {
  root: "div",
  button: { tag: "button", defaultAttrs: { type: "button" } },
  link: "a",
  input: "input",
  group: "div",
  separator: "hr",
})

/**
 * A row of controls, such as formatting buttons, that takes one tab stop.
 *
 * Follows the WAI-ARIA toolbar pattern from `@ui-sdk/core`: `Root` has `role="toolbar"`, and
 * the arrow keys move between its `Button`, `Link` and `Input` items. Give each item an `id`
 * in its slot props. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Toolbar } from "@adeptus/ui/toolbar"
 *
 * export const Format = Page.component({
 *   state: () => ({ bar: Toolbar.local({ id: "format" }) }),
 * }, (_, __, ui) => {
 *   const { bar } = ui.state.value
 *   return bar.render({}, () => Toolbar.Root(ui, bar, { attrs: { "aria-label": "Format" } },
 *     Toolbar.Button(ui, bar, { slotProps: { id: "bold" } }, "Bold"),
 *     Toolbar.Button(ui, bar, { slotProps: { id: "italic" } }, "Italic"),
 *     Toolbar.Separator(ui, bar),
 *     Toolbar.Link(ui, bar, { slotProps: { id: "help" }, attrs: { href: "/help" } }, "Help")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Toolbar = {
  /**
   * The `@ui-sdk/core` primitive behind the toolbar: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: toolbar,
  /**
   * Creates a toolbar that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ToolbarOptions>) => makePrimitive(toolbar, options),
  /**
   * Creates a toolbar owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ToolbarOptions>) => localPrimitive(toolbar, options),
  ...toolbarParts,
} as const

/**
 * The options of the `toolbar` primitive from `@ui-sdk/core/toolbar`, which
 * `Toolbar.make` and `Toolbar.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ToolbarOptions = SdkToolbarOptions
