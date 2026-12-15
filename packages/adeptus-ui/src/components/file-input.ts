import { fileInput, type FileInputOptions as SdkFileInputOptions } from "@ui-sdk/core/file-input"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `FileInput.make` returns. Parts take it, or a `FileInput.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FileInputHandle = PrimitiveHandle<typeof fileInput>

const fileInputParts = createParts(fileInput, {
  root: "div",
  input: "input",
  trigger: { tag: "button", defaultAttrs: { type: "button" } },
  dropzone: "div",
  list: "div",
  item: "div",
  "item-remove": { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A file picker with a button, a drop zone and a list of the chosen files.
 *
 * `Trigger` opens the browser's file chooser, `Dropzone` takes dropped files, and `List` is a
 * `list` of `Item` entries, each with an `ItemRemove`. `Input` is the hidden native file
 * input, which submits the files under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { FileInput } from "@adeptus/ui/file-input"
 *
 * export const Attachments = Page.component({
 *   state: () => ({ upload: FileInput.local({ id: "attachments", name: "attachments", multiple: true }) }),
 * }, (_, __, ui) => {
 *   const { upload } = ui.state.value
 *   return upload.render({}, () => FileInput.Root(ui, upload, {},
 *     FileInput.Dropzone(ui, upload, {},
 *       FileInput.Trigger(ui, upload, {}, "Choose files"),
 *       FileInput.Input(ui, upload)),
 *     FileInput.List(ui, upload)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const FileInput = {
  /**
   * The `@ui-sdk/core` primitive behind the file input: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: fileInput,
  /**
   * Creates a file input that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<FileInputOptions>) => makePrimitive(fileInput, options),
  /**
   * Creates a file input owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<FileInputOptions>) => localPrimitive(fileInput, options),
  ...fileInputParts,
} as const

/**
 * The options of the `fileInput` primitive from `@ui-sdk/core/file-input`, which
 * `FileInput.make` and `FileInput.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type FileInputOptions = SdkFileInputOptions
