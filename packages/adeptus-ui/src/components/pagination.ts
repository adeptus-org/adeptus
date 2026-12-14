import { pagination, type PaginationOptions } from "@ui-sdk/core/pagination"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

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

export const Pagination = {
  primitive: pagination,
  make: (options: PrimitiveInit<PaginationOptions>) => makePrimitive(pagination, options),
  local: (options: PrimitiveInit<PaginationOptions>) => localPrimitive(pagination, options),
  ...paginationParts,
} as const

export type { PaginationOptions }
