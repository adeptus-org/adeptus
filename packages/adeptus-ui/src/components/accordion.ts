import { accordion, type AccordionOptions as SdkAccordionOptions } from "@ui-sdk/core/accordion"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Accordion.make` returns. Parts take it, or a `Accordion.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AccordionHandle = PrimitiveHandle<typeof accordion>

const parts = createParts(accordion, {
  root: "div",
  item: "div",
  header: heading("h3"),
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  panel: { tag: "div", optional: true },
})

/**
 * A stack of sections whose headed triggers show and hide their panels.
 *
 * Follows the WAI-ARIA accordion pattern from `@ui-sdk/core`: each `Trigger` is a button with
 * `aria-expanded` inside a `Header` heading, and each `Panel` is a `region` labelled by its
 * trigger. Draw one `Item` per section and pass its `value` to the item and to its header,
 * trigger and panel. With `multiple`, several items stay open. It has no form input of its
 * own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Accordion } from "@adeptus/ui/accordion"
 *
 * export const Faq = Page.component({
 *   state: () => ({ open: ["shipping"], faq: Accordion.local({ id: "faq" }) }),
 * }, (_, __, ui) => {
 *   const { open, faq } = ui.state.value
 *   return faq.render({
 *     value: open,
 *     onValueChange: value => ui.state.update(s => ({ ...s, open: value })),
 *   }, () => Accordion.Root(ui, faq, {},
 *     Accordion.Item(ui, faq, { slotProps: { value: "shipping" } },
 *       Accordion.Header(ui, faq, { slotProps: { value: "shipping" } },
 *         Accordion.Trigger(ui, faq, { slotProps: { value: "shipping" } }, "Shipping")),
 *       Accordion.Panel(ui, faq, { slotProps: { value: "shipping" } }, "Orders ship within two days."))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Accordion = {
  /**
   * The `@ui-sdk/core` primitive behind the accordion: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: accordion,
  /**
   * Creates an accordion that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<AccordionOptions>) => makePrimitive(accordion, options),
  /**
   * Creates an accordion owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<AccordionOptions>) => localPrimitive(accordion, options),
  ...parts,
} as const

/**
 * The options of the `accordion` primitive from `@ui-sdk/core/accordion`, which
 * `Accordion.make` and `Accordion.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AccordionOptions<T extends string = string> = SdkAccordionOptions<T>
