import { triggerMenu, type TriggerMenuOptions as SdkTriggerMenuOptions } from "@ui-sdk/core/trigger-menu"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `TriggerMenu.make` returns. Parts take it, or a `TriggerMenu.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TriggerMenuHandle = PrimitiveHandle<typeof triggerMenu>

const triggerMenuParts = createParts(triggerMenu, {
  input: { tag: "input", as: ["textarea"] },
  content: { tag: "div", optional: true },
  list: "div",
  item: "div",
  "item-icon": "span",
  group: "div",
  "group-label": "div",
  separator: "hr",
  empty: "div",
  status: "div",
  hint: "div",
})

/**
 * A list of suggestions that opens when a trigger, such as `@` or `/`, is typed into an input
 * or a textarea.
 *
 * `Input` has `aria-autocomplete="list"` and `aria-haspopup="listbox"`, and `Content` holds
 * `List`, a `listbox` of `Item` options. `triggers` lists the texts that open it and what each
 * one lists. It has no form input of its own. For text of several lines, give `Input` the option
 * `as: "textarea"`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { TriggerMenu } from "@adeptus/ui/trigger-menu"
 *
 * const people = ["ada", "grace", "linus"]
 *
 * export const Mentions = Page.component({
 *   state: () => ({ open: false, query: "", menu: TriggerMenu.local({ id: "mentions", triggers: [{ char: "@" }] }) }),
 * }, (_, __, ui) => {
 *   const { query, menu } = ui.state.value
 *   return menu.render({
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *     onQueryChange: next => ui.state.update(s => ({ ...s, query: next })),
 *   }, () => ui.el("div", {},
 *     TriggerMenu.Input(ui, menu, { as: "textarea", attrs: { "aria-label": "Comment" } }),
 *     TriggerMenu.Content(ui, menu, {},
 *       TriggerMenu.List(ui, menu, {},
 *         ...people.filter(value => value.startsWith(query)).map(value =>
 *           TriggerMenu.Item(ui, menu, { slotProps: { value } }, `@${value}`))))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const TriggerMenu = {
  /**
   * The `@ui-sdk/core` primitive behind the trigger menu: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: triggerMenu,
  /**
   * Creates a trigger menu that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<TriggerMenuOptions>) => makePrimitive(triggerMenu, options),
  /**
   * Creates a trigger menu owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<TriggerMenuOptions>) => localPrimitive(triggerMenu, options),
  ...triggerMenuParts,
} as const

/**
 * The options of the `triggerMenu` primitive from `@ui-sdk/core/trigger-menu`, which
 * `TriggerMenu.make` and `TriggerMenu.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type TriggerMenuOptions<T = string> = SdkTriggerMenuOptions<T>
