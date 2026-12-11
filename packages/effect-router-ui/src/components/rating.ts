import { rating, type RatingOptions } from "@ui-sdk/core/rating"
import { createParts, makePrimitive, type PrimitiveHandle } from "../primitive"

export type RatingHandle = PrimitiveHandle<typeof rating>

const ratingParts = createParts(rating, {
  root: "div",
  item: "div",
  radio: "input",
  input: "input",
})

export const Rating = {
  primitive: rating,
  make: (options?: RatingOptions) => makePrimitive(rating, options as never),
  ...ratingParts,
} as const

export type { RatingOptions }
