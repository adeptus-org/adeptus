import { rating, type RatingOptions } from "@ui-sdk/core/rating"
import { createParts, localPrimitive, makePrimitive, type PrimitiveHandle, type PrimitiveInit } from "../primitive"

export type RatingHandle = PrimitiveHandle<typeof rating>

const ratingParts = createParts(rating, {
  root: "div",
  item: "div",
  radio: "input",
  input: "input",
})

export const Rating = {
  primitive: rating,
  make: (options: PrimitiveInit<RatingOptions>) => makePrimitive(rating, options),
  local: (options: PrimitiveInit<RatingOptions>) => localPrimitive(rating, options),
  ...ratingParts,
} as const

export type { RatingOptions }
