import { popover, type PopoverOptions as SdkPopoverOptions } from "@ui-sdk/core/popover"
import {
  createParts,
  heading,
  localPrimitive,
  makePrimitive,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `Popover.make` returns. Parts take it, or a `Popover.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PopoverHandle = PrimitiveHandle<typeof popover>

const parts = createParts(popover, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: heading("h3"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  arrow: { tag: "span", defaultAttrs: { "aria-hidden": "true" } },
  shortcut: "kbd",
})

/**
 * A non-modal dialog anchored to the button that opens it.
 *
 * Follows the WAI-ARIA dialog pattern without modality from `@ui-sdk/core`: `Trigger` has
 * `aria-haspopup="dialog"` and `aria-expanded`, and `Content` has `role="dialog"`, labelled by
 * the trigger. `Content` is drawn only while it is open, and `Close` closes it. It has no form
 * input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Popover } from "@adeptus/ui/popover"
 *
 * export const Share = Page.component({
 *   state: () => ({ open: false, share: Popover.local({ id: "share" }) }),
 * }, (_, __, ui) => {
 *   const { open, share } = ui.state.value
 *   return share.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("div", {},
 *     Popover.Trigger(ui, share, {}, "Share"),
 *     Popover.Content(ui, share, {},
 *       Popover.Title(ui, share, {}, "Share this page"),
 *       Popover.Description(ui, share, {}, "Anyone with the link can view it."),
 *       Popover.Close(ui, share, {}, "Close"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Popover = {
  /**
   * The `@ui-sdk/core` primitive behind the popover: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: popover,
  /**
   * Creates a popover that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<PopoverOptions>) => makePrimitive(popover, options),
  /**
   * Creates a popover owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<PopoverOptions>) => localPrimitive(popover, options),
  ...parts,
  // Parts newer than the control. The API reference describes each from its slot.
  /** @since 0.2.0 */
  Shortcut: parts.Shortcut,
} as const

/**
 * The options of the `popover` primitive from `@ui-sdk/core/popover`, which
 * `Popover.make` and `Popover.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PopoverOptions = SdkPopoverOptions
