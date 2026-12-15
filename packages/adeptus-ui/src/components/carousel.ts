import { carousel, type CarouselOptions as SdkCarouselOptions } from "@ui-sdk/core/carousel"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Carousel.make` returns. Parts take it, or a `Carousel.local` handle, as their
 * second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CarouselHandle = PrimitiveHandle<typeof carousel>

const carouselParts = createParts(carousel, {
  root: "div",
  viewport: "div",
  content: "div",
  item: "div",
  previous: { tag: "button", defaultAttrs: { type: "button" } },
  next: { tag: "button", defaultAttrs: { type: "button" } },
  "indicator-group": "div",
  indicator: "span",
  "play-toggle": { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A row of slides that scrolls a page at a time, with optional autoplay.
 *
 * Follows the WAI-ARIA carousel pattern from `@ui-sdk/core`: `Root` is a `region` described as
 * a carousel, each `Item` is a `group` described as a slide, and `IndicatorGroup` is a
 * `tablist` of `Indicator` tabs. `Previous`, `Next` and `PlayToggle` control `Content`. It has
 * no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Carousel } from "@adeptus/ui/carousel"
 *
 * const slides = ["Mountains", "Coast", "Desert"]
 *
 * export const Gallery = Page.component({
 *   state: () => ({ page: 0, gallery: Carousel.local({ id: "gallery" }) }),
 * }, (_, __, ui) => {
 *   const { page, gallery } = ui.state.value
 *   return gallery.render({
 *     page,
 *     onPageChange: next => ui.state.update(s => ({ ...s, page: next })),
 *   }, () => Carousel.Root(ui, gallery, { attrs: { "aria-label": "Landscapes" } },
 *     Carousel.Viewport(ui, gallery, {},
 *       Carousel.Content(ui, gallery, {},
 *         ...slides.map(title => Carousel.Item(ui, gallery, { slotProps: { id: title.toLowerCase() } }, title)))),
 *     Carousel.Previous(ui, gallery, {}, "Previous"),
 *     Carousel.Next(ui, gallery, {}, "Next")))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Carousel = {
  /**
   * The `@ui-sdk/core` primitive behind the carousel: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: carousel,
  /**
   * Creates a carousel that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<CarouselOptions>) => makePrimitive(carousel, options),
  /**
   * Creates a carousel owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<CarouselOptions>) => localPrimitive(carousel, options),
  ...carouselParts,
} as const

/**
 * The options of the `carousel` primitive from `@ui-sdk/core/carousel`, which
 * `Carousel.make` and `Carousel.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type CarouselOptions = SdkCarouselOptions
