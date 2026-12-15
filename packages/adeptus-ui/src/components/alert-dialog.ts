import { alertDialog, type AlertDialogOptions as SdkAlertDialogOptions } from "@ui-sdk/core/alert-dialog"
import {
  createParts,
  heading,
  localPrimitive,
  makePrimitive,
  type PrimitiveHandle,
  type PrimitiveInit,
} from "../primitive"

/**
 * The handle `AlertDialog.make` returns. Parts take it, or a `AlertDialog.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AlertDialogHandle = PrimitiveHandle<typeof alertDialog>

const alertDialogParts = createParts(alertDialog, {
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  backdrop: { tag: "div", optional: true },
  content: { tag: "div", optional: true },
  title: heading("h3"),
  description: "p",
  close: { tag: "button", defaultAttrs: { type: "button" } },
  shortcut: "span",
})

/**
 * A modal dialog that asks for a decision before the page can be used again.
 *
 * Follows the WAI-ARIA alert dialog pattern from `@ui-sdk/core`: `Content` has
 * `role="alertdialog"` and `aria-modal="true"` and is labelled by `Title`, and `Trigger` has
 * `aria-haspopup="dialog"`. `Backdrop` and `Content` are drawn only while it is open, and
 * `Close` closes it. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { AlertDialog } from "@adeptus/ui/alert-dialog"
 *
 * export const DeleteProject = Page.component({
 *   state: () => ({ open: false, confirm: AlertDialog.local({ id: "delete-project" }) }),
 * }, (_, __, ui) => {
 *   const { open, confirm } = ui.state.value
 *   return confirm.render({
 *     open,
 *     onOpenChange: next => ui.state.update(s => ({ ...s, open: next })),
 *   }, () => ui.el("section", {},
 *     AlertDialog.Trigger(ui, confirm, {}, "Delete project"),
 *     AlertDialog.Backdrop(ui, confirm),
 *     AlertDialog.Content(ui, confirm, {},
 *       AlertDialog.Title(ui, confirm, {}, "Delete this project?"),
 *       AlertDialog.Description(ui, confirm, {}, "Its tasks are deleted with it."),
 *       AlertDialog.Close(ui, confirm, {}, "Cancel"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const AlertDialog = {
  /**
   * The `@ui-sdk/core` primitive behind the alert dialog: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: alertDialog,
  /**
   * Creates an alert dialog that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<AlertDialogOptions>) => makePrimitive(alertDialog, options),
  /**
   * Creates an alert dialog owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<AlertDialogOptions>) => localPrimitive(alertDialog, options),
  ...alertDialogParts,
} as const

/**
 * The options of the `alertDialog` primitive from `@ui-sdk/core/alert-dialog`, which
 * `AlertDialog.make` and `AlertDialog.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type AlertDialogOptions = SdkAlertDialogOptions
