import { resizable, type ResizableOptions as SdkResizableOptions } from "@ui-sdk/core/resizable"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Resizable.make` returns. Parts take it, or a `Resizable.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ResizableHandle = PrimitiveHandle<typeof resizable>

const resizableParts = createParts(resizable, {
  root: "div",
  panel: "div",
  handle: "div",
})

/**
 * Panels separated by handles that resize them.
 *
 * Follows the WAI-ARIA window splitter pattern from `@ui-sdk/core`: each `Handle` between two
 * `Panel`s has `role="separator"` and moves by drag or by key. `onLayoutChange` reports the
 * sizes. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Resizable } from "@adeptus/ui/resizable"
 *
 * export const Editor = Page.component({
 *   state: () => ({ layout: [30, 70], panes: Resizable.local({ id: "editor-panes" }) }),
 * }, (_, __, ui) => {
 *   const { layout, panes } = ui.state.value
 *   return panes.render({
 *     layout,
 *     onLayoutChange: next => ui.state.update(s => ({ ...s, layout: next })),
 *   }, () => Resizable.Root(ui, panes, {},
 *     Resizable.Panel(ui, panes, { slotProps: { id: "files" } }, "Files"),
 *     Resizable.Handle(ui, panes, { attrs: { "aria-label": "Resize files" } }),
 *     Resizable.Panel(ui, panes, { slotProps: { id: "editor" } }, "Editor")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Resizable = {
  /**
   * The `@ui-sdk/core` primitive behind the resizable layout: its slots, options and
   * behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: resizable,
  /**
   * Creates a resizable layout that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ResizableOptions>) => makePrimitive(resizable, options),
  /**
   * Creates a resizable layout owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ResizableOptions>) => localPrimitive(resizable, options),
  ...resizableParts,
} as const

/**
 * The options of the `resizable` primitive from `@ui-sdk/core/resizable`, which
 * `Resizable.make` and `Resizable.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ResizableOptions = SdkResizableOptions
