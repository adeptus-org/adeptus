import { progress, type ProgressOptions as SdkProgressOptions } from "@ui-sdk/core/progress"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Progress.make` returns. Parts take it, or a `Progress.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ProgressHandle = PrimitiveHandle<typeof progress>

const progressParts = createParts(progress, {
  root: "div",
  track: "div",
  indicator: "span",
  label: "label",
  value: "div",
})

/**
 * A progress bar for a task that moves toward completion.
 *
 * Follows the WAI-ARIA progressbar role from `@ui-sdk/core`: `Root` has `role="progressbar"`
 * with its bounds, labelled by `Label`. `Indicator` fills `Track`, and `Value` is hidden from
 * assistive technology and draws no text of its own. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Progress } from "@adeptus/ui/progress"
 *
 * export const Upload = Page.component({
 *   state: () => ({ progress: Progress.local({ id: "upload", value: 40 }) }),
 * }, (_, __, ui) => {
 *   const { progress } = ui.state.value
 *   return progress.render({}, () => Progress.Root(ui, progress, {},
 *     Progress.Label(ui, progress, {}, "Uploading"),
 *     Progress.Track(ui, progress, {}, Progress.Indicator(ui, progress)),
 *     Progress.Value(ui, progress, {}, "40%")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Progress = {
  /**
   * The `@ui-sdk/core` primitive behind the progress bar: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: progress,
  /**
   * Creates a progress bar that lives as long as the current `Scope`, for a layer or a
   * service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ProgressOptions>) => makePrimitive(progress, options),
  /**
   * Creates a progress bar owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ProgressOptions>) => localPrimitive(progress, options),
  ...progressParts,
} as const

/**
 * The options of the `progress` primitive from `@ui-sdk/core/progress`, which
 * `Progress.make` and `Progress.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ProgressOptions = SdkProgressOptions
