import { pagination, type PaginationOptions as SdkPaginationOptions } from "@ui-sdk/core/pagination"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

/**
 * The handle `Pagination.make` returns. Parts take it, or a `Pagination.local` handle, as
 * their second argument.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PaginationHandle = PrimitiveHandle<typeof pagination>

const paginationParts = createParts(pagination, {
  root: "nav",
  list: "div",
  item: "div",
  // Anchors with getHref, buttons without: the primitive gives buttons their type.
  link: { tag: "a", unlinked: "button" },
  previous: { tag: "a", unlinked: "button" },
  next: { tag: "a", unlinked: "button" },
  first: { tag: "a", unlinked: "button" },
  last: { tag: "a", unlinked: "button" },
  ellipsis: "span",
})

/**
 * Page navigation with previous, next, first, last and numbered steps.
 *
 * `Root` has `role="navigation"` around `List`, a `list` of `Item` entries. Steps are links
 * while the control has `getHref` and buttons otherwise. It has no form input of its own.
 *
 * @example
 * ```ts
 * import { Page } from "@adeptus/core/web"
 * import { Pagination } from "@adeptus/ui/pagination"
 *
 * export const Pages = Page.component({
 *   state: () => ({ page: 1, pages: Pagination.local({ id: "results-pages", pageCount: 3 }) }),
 * }, (_, __, ui) => {
 *   const { page, pages } = ui.state.value
 *   return pages.render({
 *     page,
 *     onPageChange: next => ui.state.update(s => ({ ...s, page: next })),
 *   }, () => Pagination.Root(ui, pages, { attrs: { "aria-label": "Results" } },
 *     Pagination.List(ui, pages, {},
 *       Pagination.Previous(ui, pages, {}, "Previous"),
 *       ...[1, 2, 3].map(value => Pagination.Item(ui, pages, {},
 *         Pagination.Link(ui, pages, { slotProps: { page: value } }, String(value)))),
 *       Pagination.Next(ui, pages, {}, "Next"))))
 * })
 * ```
 *
 * @since 0.1.0
 * @category Controls
 */
export const Pagination = {
  /**
   * The `@ui-sdk/core` primitive behind the pagination: its slots, options and behaviour.
   *
   * @since 0.1.0
   * @category Controls
   */
  primitive: pagination,
  /**
   * Creates a pagination that lives as long as the current `Scope`, for a layer or a service.
   *
   * `id` names its parts and must be the same on the server and in the browser. A component
   * draws it again only where it follows `handle.tick`. The Effects its callbacks return run
   * with the services of the fiber that creates it.
   *
   * @since 0.1.0
   * @category Controls
   */
  make: (options: PrimitiveInit<PaginationOptions>) => makePrimitive(pagination, options),
  /**
   * Creates a pagination owned by one `Page.component`: allocate it in the component's `state`
   * and draw its parts inside `handle.render(snapshot, draw)`.
   *
   * It draws again only when its component does, so pass every value it changes in the
   * snapshot. It starts when its first part mounts and stops once none is mounted. The Effects
   * its callbacks return run with the services of the page that draws it.
   *
   * @since 0.2.0
   * @category Controls
   */
  local: (options: PrimitiveInit<PaginationOptions>) => localPrimitive(pagination, options),
  ...paginationParts,
} as const

/**
 * The options of the `pagination` primitive from `@ui-sdk/core/pagination`, which
 * `Pagination.make` and `Pagination.local` take with an `id`.
 *
 * Each option's comment in the SDK describes its behaviour. A callback among them may return
 * an Effect, which the control runs.
 *
 * @since 0.1.0
 * @category Controls
 */
export type PaginationOptions = SdkPaginationOptions
