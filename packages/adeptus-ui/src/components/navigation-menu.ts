import { navigationMenu, type NavigationMenuOptions as SdkNavigationMenuOptions } from "@ui-sdk/core/navigation-menu"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `NavigationMenu.make` returns. Parts take it, or a `NavigationMenu.local` handle,
 * as their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type NavigationMenuHandle = PrimitiveHandle<typeof navigationMenu>

const navigationMenuParts = createParts(navigationMenu, {
  // A navigation landmark, or a plain element when nested in another menu's content.
  root: { tag: "nav", as: ["div"] },
  list: { tag: "ul", as: ["ol", "div"] },
  item: { tag: "li", as: ["div"] },
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  link: "a",
  "link-icon": "span",
  viewport: { tag: "div", optional: true },
  indicator: "span",
})

/**
 * A site navigation whose items open panels of links.
 *
 * Follows the WAI-ARIA disclosure navigation pattern from `@ui-sdk/core`: `Root` is a `<nav>`,
 * each `Trigger` is a button with `aria-expanded` that shows its item's `Content`, and `Link`
 * draws an `<a>`. Pass the item's `value` to its trigger and content. It has no form input of
 * its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { NavigationMenu } from "@adeptus/ui/navigation-menu"
 *
 * export const SiteNav = Page.component({
 *   state: () => ({ open: null as string | null, nav: NavigationMenu.local({ id: "site-nav" }) }),
 * }, (_, __, ui) => {
 *   const { open, nav } = ui.state.value
 *   return nav.render({
 *     value: open,
 *     onValueChange: value => ui.state.update(s => ({ ...s, open: value })),
 *   }, () => NavigationMenu.Root(ui, nav, { attrs: { "aria-label": "Main" } },
 *     NavigationMenu.List(ui, nav, {},
 *       NavigationMenu.Item(ui, nav, { slotProps: { value: "products" } },
 *         NavigationMenu.Trigger(ui, nav, { slotProps: { value: "products" } }, "Products"),
 *         NavigationMenu.Content(ui, nav, { slotProps: { value: "products" } },
 *           NavigationMenu.Link(ui, nav, { attrs: { href: "/products/cards" } }, "Cards"))),
 *       NavigationMenu.Item(ui, nav, { slotProps: { value: "pricing" } },
 *         NavigationMenu.Link(ui, nav, { attrs: { href: "/pricing" } }, "Pricing")))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const NavigationMenu = {
  /**
   * The `@ui-sdk/core` primitive behind the navigation menu: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: navigationMenu,
  /**
   * Creates a navigation menu that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<NavigationMenuOptions>) => makePrimitive(navigationMenu, options),
  /**
   * Creates a navigation menu owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<NavigationMenuOptions>) => localPrimitive(navigationMenu, options),
  ...navigationMenuParts,
} as const

/**
 * The options of the `navigationMenu` primitive from `@ui-sdk/core/navigation-menu`, which
 * `NavigationMenu.make` and `NavigationMenu.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type NavigationMenuOptions<T extends string = string> = SdkNavigationMenuOptions<T>
