import { pagination, type PaginationOptions } from "@ui-sdk/core/pagination"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type PaginationHandle = PrimitiveHandle<typeof pagination>

const paginationParts = createParts(pagination, {
  root: "div",
  list: "div",
  item: "div",
  link: "a",
  previous: { tag: "button", defaultAttrs: { type: "button" } },
  next: { tag: "button", defaultAttrs: { type: "button" } },
  first: { tag: "button", defaultAttrs: { type: "button" } },
  last: { tag: "button", defaultAttrs: { type: "button" } },
  ellipsis: "span",
})

export const Pagination = {
  primitive: pagination,
  make: (options?: PaginationOptions) => makePrimitive(pagination, options as never),
  ...paginationParts,
} as const

export type { PaginationOptions }
