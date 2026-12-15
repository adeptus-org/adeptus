import { menubar, type MenubarOptions as SdkMenubarOptions } from "@ui-sdk/core/menubar"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Menubar.make` returns. Parts take it, or a `Menubar.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type MenubarHandle = PrimitiveHandle<typeof menubar>

const menubarParts = createParts(menubar, {
  root: "div",
})

/**
 * A bar of menus, as in a desktop application.
 *
 * `Root` has `role="menubar"`. Each of its menus is a `Menu` made with the bar's handle as
 * its `menubar`: its trigger is then an item of the bar, and the arrow keys move between the
 * menus. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Menu } from "@adeptus/ui/menu"
 * import { Menubar } from "@adeptus/ui/menubar"
 *
 * export const AppMenu = Page.component({
 *   state: () => {
 *     const bar = Menubar.local({ id: "app-menu" })
 *     return { bar, file: Menu.local({ id: "file-menu", menubar: bar }) }
 *   },
 * }, (_, __, ui) => {
 *   const { bar, file } = ui.state.value
 *   return bar.render({}, () => Menubar.Root(ui, bar, { attrs: { "aria-label": "Application" } },
 *     file.render({}, () => ui.el("div", {},
 *       Menu.Trigger(ui, file, {}, "File"),
 *       Menu.Content(ui, file, {}, Menu.Item(ui, file, { slotProps: { value: "new" } }, "New"))))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Menubar = {
  /**
   * The `@ui-sdk/core` primitive behind the menubar: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: menubar,
  /**
   * Creates a menubar that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<MenubarOptions>) => makePrimitive(menubar, options),
  /**
   * Creates a menubar owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<MenubarOptions>) => localPrimitive(menubar, options),
  ...menubarParts,
} as const

/**
 * The options of the `menubar` primitive from `@ui-sdk/core/menubar`, which
 * `Menubar.make` and `Menubar.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type MenubarOptions = SdkMenubarOptions
