import { scrollArea, type ScrollAreaOptions as SdkScrollAreaOptions } from "@ui-sdk/core/scroll-area"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `ScrollArea.make` returns. Parts take it, or a `ScrollArea.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ScrollAreaHandle = PrimitiveHandle<typeof scrollArea>

const scrollAreaParts = createParts(scrollArea, {
  root: "div",
  viewport: "div",
  content: "div",
  scrollbar: "div",
  thumb: "span",
  corner: "div",
  "scroll-to-end": { tag: "button", defaultAttrs: { type: "button" } },
})

/**
 * A scrolling region with scrollbars that can be styled.
 *
 * `Viewport` scrolls natively. Each `Scrollbar`, with its `Thumb`, is hidden from assistive
 * technology, and `stickToEnd` keeps the area at its end as content grows. It has no form
 * input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { ScrollArea } from "@adeptus/ui/scroll-area"
 *
 * export const Log = Page.component({
 *   state: () => ({ area: ScrollArea.local({ id: "log", stickToEnd: true }) }),
 * }, (_, __, ui) => {
 *   const { area } = ui.state.value
 *   return area.render({}, () => ScrollArea.Root(ui, area, {},
 *     ScrollArea.Viewport(ui, area, {},
 *       ScrollArea.Content(ui, area, {}, "Build started…")),
 *     ScrollArea.Scrollbar(ui, area, {}, ScrollArea.Thumb(ui, area))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const ScrollArea = {
  /**
   * The `@ui-sdk/core` primitive behind the scroll area: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: scrollArea,
  /**
   * Creates a scroll area that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<ScrollAreaOptions>) => makePrimitive(scrollArea, options),
  /**
   * Creates a scroll area owned by one `Page.component`: allocate it in the component's
   * `state` and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<ScrollAreaOptions>) => localPrimitive(scrollArea, options),
  ...scrollAreaParts,
} as const

/**
 * The options of the `scrollArea` primitive from `@ui-sdk/core/scroll-area`, which
 * `ScrollArea.make` and `ScrollArea.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type ScrollAreaOptions = SdkScrollAreaOptions
