import { menuArrow, menuCheckable, menuContextTrigger, menuItemIcons } from "@ui-sdk/core/renderer"
import { menu, type MenuOptions as SdkMenuOptions } from "@ui-sdk/core/menu"
import type { menubar } from "@ui-sdk/core/menubar"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"
import type { PrimitiveParts } from "../handle"
import { apiOf, parentOf } from "../joins"

/**
 * The handle `Menu.make` returns. Parts take it, or a `Menu.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type MenuHandle = PrimitiveHandle<typeof menu>

const menuParts = createParts(menu, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  item: "div",
  group: "div",
  "group-label": "div",
  separator: "hr",
  shortcut: "span",
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" }, feature: menuArrow },
  "checkbox-item": { tag: "div", feature: menuCheckable },
  "context-trigger": { tag: "div", feature: menuContextTrigger },
  "item-icon": { tag: "span", feature: menuItemIcons },
  "item-indicator": { tag: "span", optional: true, feature: menuCheckable },
  "radio-group": { tag: "div", feature: menuCheckable },
  "radio-item": { tag: "div", feature: menuCheckable },
})

/**
 * A menu of actions that a button, or a right click, opens.
 *
 * Follows the WAI-ARIA menu button pattern from `@ui-sdk/core`: `Trigger` has
 * `aria-haspopup="menu"` and opens `Content`, a `menu` of `Item` menu items. `CheckboxItem`
 * and `RadioItem` are checkable items, `ContextTrigger` opens the menu on a right click, and
 * `onAction` receives the chosen item's value. Pass a `Menubar` handle as `menubar` to make it
 * one of that bar's menus, and another menu's handle as `parent` to make it a submenu of that
 * menu: its `Trigger`, drawn inside the parent's `Content`, is then an item of the parent. It
 * has no form input of its own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Page } from "@adeptus/core/web"
 * import { Menu } from "@adeptus/ui/menu"
 *
 * export const Actions = Page.component({
 *   state: () => {
 *     const menu = Menu.local({ id: "row-actions" })
 *     return { open: false, moving: false, menu, move: Menu.local({ id: "row-move", parent: menu }) }
 *   },
 * }, (_, __, ui) => {
 *   const { open, moving, menu, move } = ui.state.value
 *   return menu.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *     onAction: value => Effect.log(`Chose ${value}`),
 *   }, () => ui.el("div", {},
 *     Menu.Trigger(ui, menu, {}, "Actions"),
 *     Menu.Content(ui, menu, {},
 *       Menu.Item(ui, menu, { slotProps: { value: "rename" } }, "Rename"),
 *       move.render({
 *         open: moving,
 *         onOpenChange: next => ui.state.update(s => ({ ...s, moving: next })),
 *       }, () => ui.fragment(
 *         Menu.Trigger(ui, move, {}, "Move to"),
 *         Menu.Content(ui, move, {},
 *           Menu.Item(ui, move, { slotProps: { value: "archive" } }, "Archive"),
 *           Menu.Item(ui, move, { slotProps: { value: "trash" } }, "Trash")))),
 *       Menu.Separator(ui, menu),
 *       Menu.Item(ui, menu, { slotProps: { value: "delete" } }, "Delete"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Menu = {
  /**
   * The `@ui-sdk/core` primitive behind the menu: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: menu,
  /**
   * Creates a menu that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: MenuInit) => makePrimitive(menu, joined(options)),
  /**
   * Creates a menu owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: MenuInit) => localPrimitive(menu, joined(options)),
  ...menuParts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Arrow: menuParts.Arrow,
  /** @since 0.2.0 */
  CheckboxItem: menuParts.CheckboxItem,
  /** @since 0.2.0 */
  ContextTrigger: menuParts.ContextTrigger,
  /** @since 0.2.0 */
  ItemIcon: menuParts.ItemIcon,
  /** @since 0.2.0 */
  ItemIndicator: menuParts.ItemIndicator,
  /** @since 0.2.0 */
  RadioGroup: menuParts.RadioGroup,
  /** @since 0.2.0 */
  RadioItem: menuParts.RadioItem,
} as const

/**
 * The options of the `menu` primitive from `@ui-sdk/core/menu`, which
 * `Menu.make` and `Menu.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type MenuOptions = SdkMenuOptions

/**
 * What `Menu.make` and `Menu.local` take: the menu's options and `id`, and the menubar or the
 * menu it belongs to.
 *
 * @since 0.2.0
 * @category Controls
 */
export type MenuInit = PrimitiveInit<MenuOptions> & {
  /**
   * The `Menubar` it belongs to. Its `Trigger` is then a `menuitem` of the bar, the arrow keys
   * move between the bar's menus, and opening one closes the others.
   */
  readonly menubar?: PrimitiveParts<typeof menubar>
  /**
   * The menu it is a submenu of. Its `Trigger`, drawn inside that menu's `Content`, is then an
   * item of it, which opens the submenu on hover, `ArrowRight`, `Enter` or `Space`.
   * `ArrowLeft` or `Escape` closes the submenu and returns focus to its trigger. Its items'
   * values go to the outermost menu's `onAction`.
   */
  readonly parent?: PrimitiveParts<typeof menu>
}

const joined = ({ menubar, parent, ...options }: MenuInit) => ({
  ...options,
  ...(menubar === undefined ? {} : { menubar: apiOf(menubar) }),
  ...(parent === undefined ? {} : { parent: parentOf(parent) }),
})
