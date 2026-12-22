// The shop's links to the pages that take a parameter. Each says it returns a string: these
// pages draw the views that link to them, so an inferred type would refer to itself.
import { app, collection, product, search, stickers } from "./app"

export const productHref = (slug: string, variant?: string): string =>
  app.href(product, { slug }, { search: { variant } })

/** Stickers have a page of their own instead of a collection's. */
export const collectionHref = (slug: string): string =>
  slug === "stickers" ? app.href(stickers) : app.href(collection, { slug })

export const searchHref = (q?: string): string => app.href(search, { search: { q } })
