import { imageCropper, type ImageCropperOptions as SdkImageCropperOptions } from "@ui-sdk/core/image-cropper"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `ImageCropper.make` returns. Parts take it, or a `ImageCropper.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ImageCropperHandle = PrimitiveHandle<typeof imageCropper>

const imageCropperParts = createParts(imageCropper, {
  root: "div",
  viewport: "div",
  image: "img",
  selection: "div",
  grid: "div",
  handle: "div",
  zoom: { tag: "button", defaultAttrs: { type: "button" } },
  rotate: { tag: "button", defaultAttrs: { type: "button" } },
  flip: { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A cropper that selects part of an image, with zoom, rotation and flipping.
 *
 * `Root` is a `group`. `Selection` is a `slider` described as the crop area, each `Handle` is
 * a `slider` that resizes it, and `Zoom` is a range input. `onCropChange` and `onCropCommit`
 * report the crop. `@ui-sdk/core` marks this control experimental. It has no form input of its
 * own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { ImageCropper } from "@adeptus/ui/image-cropper"
 *
 * export const Portrait = Page.component({
 *   state: () => ({ cropper: ImageCropper.local({ id: "portrait", src: "/uploads/portrait.jpg", aspectRatio: 1 }) }),
 * }, (_, __, ui) => {
 *   const { cropper } = ui.state.value
 *   return cropper.render({}, () => ImageCropper.Root(ui, cropper, {},
 *     ImageCropper.Viewport(ui, cropper, {},
 *       ImageCropper.Image(ui, cropper, { attrs: { alt: "Portrait" } }),
 *       ImageCropper.Selection(ui, cropper, {}, ImageCropper.Grid(ui, cropper))),
 *     ImageCropper.Zoom(ui, cropper)))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const ImageCropper = {
  /**
   * The `@ui-sdk/core` primitive behind the image cropper: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: imageCropper,
  /**
   * Creates an image cropper that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ImageCropperOptions>) => makePrimitive(imageCropper, options),
  /**
   * Creates an image cropper owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ImageCropperOptions>) => localPrimitive(imageCropper, options),
  ...imageCropperParts,
} as const

/**
 * The options of the `imageCropper` primitive from `@ui-sdk/core/image-cropper`, which
 * `ImageCropper.make` and `ImageCropper.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ImageCropperOptions = SdkImageCropperOptions
