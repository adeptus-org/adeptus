import { dialog, type DialogOptions } from "@ui-sdk/core/dialog"
import { createParts, heading, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Dialog.make` returns. Parts take it, or a `Dialog.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type DialogHandle = PrimitiveHandle<typeof dialog>

const parts = createParts(dialog, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  backdrop: { tag: "div", optional: true },
  viewport: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: heading("h2"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "kbd",
})

/**
 * A modal dialog drawn over the page.
 *
 * Follows the WAI-ARIA dialog pattern from `@ui-sdk/core`: `Content` has `role="dialog"` and
 * `aria-modal="true"` and is labelled by `Title`, and `Trigger` has `aria-haspopup="dialog"`.
 * `Backdrop` and `Content` are drawn only while it is open, and `Close` closes it. It has no
 * form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Dialog } from "@adeptus/ui/dialog"
 *
 * export const Invite = Page.component({
 *   state: () => ({ open: false, dialog: Dialog.local({ id: "invite" }) }),
 * }, (_, __, ui) => {
 *   const { open, dialog } = ui.state.value
 *   return dialog.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("section", {},
 *     Dialog.Trigger(ui, dialog, {}, "Invite"),
 *     Dialog.Backdrop(ui, dialog),
 *     Dialog.Content(ui, dialog, {},
 *       Dialog.Title(ui, dialog, {}, "Invite people"),
 *       Dialog.Description(ui, dialog, {}, "They get an email with a link."),
 *       Dialog.Close(ui, dialog, {}, "Done"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Dialog = {
  /**
   * The `@ui-sdk/core` primitive behind the dialog: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: dialog,
  /**
   * Creates a dialog that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<DialogOptions>) => makePrimitive(dialog, options),
  /**
   * Creates a dialog owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<DialogOptions>) => localPrimitive(dialog, options),
  ...parts,
} as const

export type { DialogOptions }
