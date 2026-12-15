import { menu, type MenuOptions } from "@ui-sdk/core/menu"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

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
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
  "checkbox-item": "div",
  "context-trigger": "div",
  "item-icon": "span",
  "item-indicator": { tag: "span", optional: true },
  "radio-group": "div",
  "radio-item": "div",
})

/**
 * A menu of actions that a button, or a right click, opens.
 *
 * Follows the WAI-ARIA menu button pattern from `@ui-sdk/core`: `Trigger` has
 * `aria-haspopup="menu"` and opens `Content`, a `menu` of `Item` menu items. `CheckboxItem`
 * and `RadioItem` are checkable items, `ContextTrigger` opens the menu on a right click, and
 * `onAction` receives the chosen item's value. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Page } from "@adeptus/core/web"
 * import { Menu } from "@adeptus/ui/menu"
 *
 * export const Actions = Page.component({
 *   state: () => ({ open: false, menu: Menu.local({ id: "row-actions" }) }),
 * }, (_, __, ui) => {
 *   const { open, menu } = ui.state.value
 *   return menu.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *     onAction: value => Effect.log(`Chose ${value}`),
 *   }, () => ui.el("div", {},
 *     Menu.Trigger(ui, menu, {}, "Actions"),
 *     Menu.Content(ui, menu, {},
 *       Menu.Item(ui, menu, { slotProps: { value: "rename" } }, "Rename"),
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
  make: (options: PrimitiveInit<MenuOptions>) => makePrimitive(menu, options),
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
  local: (options: PrimitiveInit<MenuOptions>) => localPrimitive(menu, options),
  ...menuParts,
} as const

export type { MenuOptions }
