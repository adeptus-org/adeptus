import { hoverCard, type HoverCardOptions as SdkHoverCardOptions } from "@ui-sdk/core/hover-card"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `HoverCard.make` returns. Parts take it, or a `HoverCard.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type HoverCardHandle = PrimitiveHandle<typeof hoverCard>

const hoverCardParts = createParts(hoverCard, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  content: { tag: "div", optional: true },
  arrow: { tag: "span", optional: true, defaultAttrs: { "aria-hidden": "true" } },
})

/**
 * A card that previews what its trigger points to while the trigger is hovered or focused.
 *
 * `Trigger` opens `Content` on hover or focus and Escape closes it. `Content` and `Arrow` are
 * drawn only while it is open. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { HoverCard } from "@adeptus/ui/hover-card"
 *
 * export const Mention = Page.component({
 *   state: () => ({ open: false, card: HoverCard.local({ id: "mention-ada" }) }),
 * }, (_, __, ui) => {
 *   const { open, card } = ui.state.value
 *   return card.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("span", {},
 *     HoverCard.Trigger(ui, card, {}, "@ada"),
 *     HoverCard.Content(ui, card, {}, "Ada Lovelace, analyst.")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const HoverCard = {
  /**
   * The `@ui-sdk/core` primitive behind the hover card: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: hoverCard,
  /**
   * Creates a hover card that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<HoverCardOptions>) => makePrimitive(hoverCard, options),
  /**
   * Creates a hover card owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<HoverCardOptions>) => localPrimitive(hoverCard, options),
  ...hoverCardParts,
} as const

/**
 * The options of the `hoverCard` primitive from `@ui-sdk/core/hover-card`, which
 * `HoverCard.make` and `HoverCard.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type HoverCardOptions = SdkHoverCardOptions
