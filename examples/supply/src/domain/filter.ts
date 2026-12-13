import { Option, Schema } from "effect"
import type { Catalog } from "./data.ts"

const decodeBound = Schema.decodeUnknownOption(Schema.NumberFromString.check(Schema.isGreaterThanOrEqualTo(0)))

export class FilterError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function priceBound(value: string | null, fallback: number) {
  if (!value) return fallback
  const bound = decodeBound(value)
  if (Option.isNone(bound) || !Number.isFinite(bound.value)) throw new FilterError(400, "Invalid price filter.")
  return bound.value
}

/** Both the HTTP catalog and a client that already has its full snapshot use this projection. */
export function filterCatalog(all: Catalog, params: URLSearchParams): Catalog {
  const collection = params.get("collection")
  const category = params.get("category")
  const collectionNames = new Map(all.collections.map((f) => [f.slug, f.name]))
  const categoryNames = new Map(all.categories.map((f) => [f.slug, f.name]))
  if (collection && !collectionNames.has(collection)) throw new FilterError(404, "Collection not found.")
  if (category && !categoryNames.has(category)) throw new FilterError(404, "Category not found.")

  const min = priceBound(params.get("min"), 0)
  const max = priceBound(params.get("max"), Infinity)
  const q = (params.get("q") ?? "").trim().toLowerCase()
  const products = all.products.filter((p) => {
    if ((collection && collection !== p.collection) || (category && category !== p.category)) return false
    if (!(p.prices ?? [p.price]).some((price) => price >= min && price <= max)) return false
    const terms = [p.name, collectionNames.get(p.collection), categoryNames.get(p.category)]
    return !q || terms.some((term) => term?.toLowerCase().includes(q))
  })
  return { ...all, products }
}
