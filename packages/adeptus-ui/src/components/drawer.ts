import { drawer, type DrawerOptions as SdkDrawerOptions } from "@ui-sdk/core/drawer"
import {
  createParts,
  heading,
  localPrimitive,
  makePrimitive,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Drawer.make` returns. Parts take it, or a `Drawer.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DrawerHandle = PrimitiveHandle<typeof drawer>

const drawerParts = createParts(drawer, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  title: heading("h3"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "span",
  backdrop: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  handle: "div",
  outlet: "div",
})

/**
 * A dialog that slides in from an edge of the screen and can rest at several sizes.
 *
 * Follows the WAI-ARIA dialog pattern from `@ui-sdk/core`: `Content` has `role="dialog"` and
 * `aria-modal="true"` and is labelled by `Title`, and `Trigger` has `aria-haspopup="dialog"`.
 * `Handle` is a button on the drawer, and `Backdrop`, `Viewport` and `Content` are drawn only
 * while it is open. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Drawer } from "@adeptus/ui/drawer"
 *
 * export const Cart = Page.component({
 *   state: () => ({ open: false, cart: Drawer.local({ id: "cart" }) }),
 * }, (_, __, ui) => {
 *   const { open, cart } = ui.state.value
 *   return cart.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("section", {},
 *     Drawer.Trigger(ui, cart, {}, "Cart"),
 *     Drawer.Backdrop(ui, cart),
 *     Drawer.Viewport(ui, cart, {},
 *       Drawer.Content(ui, cart, {},
 *         Drawer.Handle(ui, cart),
 *         Drawer.Title(ui, cart, {}, "Your cart"),
 *         Drawer.Close(ui, cart, {}, "Close")))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Drawer = {
  /**
   * The `@ui-sdk/core` primitive behind the drawer: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: drawer,
  /**
   * Creates a drawer that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<DrawerOptions>) => makePrimitive(drawer, options),
  /**
   * Creates a drawer owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * A `side` given to `render`, such as one chosen from the window's width, places the drawer at
   * once. `Viewport` and `Content` show it in `data-side` from the moment the drawer lays itself
   * out in the browser, which reads the page's direction, and they are drawn again whenever it
   * moves. Until then, in the server's HTML and the first frame, `data-side` is the side given to
   * `local`, `"bottom"` by default.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<DrawerOptions>) => localPrimitive(drawer, options),
  ...drawerParts,
} as const

/**
 * The options of the `drawer` primitive from `@ui-sdk/core/drawer`, which
 * `Drawer.make` and `Drawer.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DrawerOptions = SdkDrawerOptions
