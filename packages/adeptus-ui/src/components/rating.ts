import { rating, type RatingOptions as SdkRatingOptions } from "@ui-sdk/core/rating"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Rating.make` returns. Parts take it, or a `Rating.local` handle, as their second
 * argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type RatingHandle = PrimitiveHandle<typeof rating>

const ratingParts = createParts(rating, {
  root: "div",
  item: "div",
  radio: "input",
  input: "input",
})

/**
 * A star rating that picks a number of stars.
 *
 * Follows the WAI-ARIA radio group pattern from `@ui-sdk/core`: `Root` has `role="radiogroup"`
 * and each `Item` holds a `Radio` with `role="radio"`. `Input` is a hidden native radio per
 * item, which submits the rating under `name`.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Rating } from "@adeptus/ui/rating"
 *
 * export const Review = Page.component({
 *   state: () => ({ stars: 4, rating: Rating.local({ id: "review", name: "stars" }) }),
 * }, (_, __, ui) => {
 *   const { stars, rating } = ui.state.value
 *   return rating.render({
 *     value: stars,
 *     onValueChange: value => ui.state.update(s => ({ ...s, stars: value ?? 0 })),
 *   }, () => Rating.Root(ui, rating, { attrs: { "aria-label": "Rating" } },
 *     ...[1, 2, 3, 4, 5].map(index => Rating.Item(ui, rating, { slotProps: { index } },
 *       Rating.Radio(ui, rating, { slotProps: { value: String(index) } }),
 *       Rating.Input(ui, rating, { slotProps: { value: String(index) } }),
 *       "★"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Rating = {
  /**
   * The `@ui-sdk/core` primitive behind the rating: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: rating,
  /**
   * Creates a rating that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<RatingOptions>) => makePrimitive(rating, options),
  /**
   * Creates a rating owned by one `Page.component`: allocate it in the component's `state` and
   * draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<RatingOptions>) => localPrimitive(rating, options),
  ...ratingParts,
} as const

/**
 * The options of the `rating` primitive from `@ui-sdk/core/rating`, which
 * `Rating.make` and `Rating.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type RatingOptions = SdkRatingOptions
