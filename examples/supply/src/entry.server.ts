// The shop on Node (`vp dev` and `node dist/server/start.mjs`). The generated entry
// serves pages, forms and queries; this one also answers the inventory under /api and the
// product images under /art, which no page, query or form describes.
import { readFile } from "node:fs/promises"
import { Option, Predicate } from "effect"
import { createSupplyBackend } from "./server/backend"
import { proxyApi } from "./server/proxy"
import { storefront } from "./server/storefront"

// A deployed inventory API when SUPPLY_API_ORIGIN names one, unless SUPPLY_LOCAL_API=1:
// otherwise this server keeps the inventory and its bags in memory.
const deployed = Option.fromUndefinedOr(process.env.SUPPLY_API_ORIGIN).pipe(
  Option.filter((origin) => origin !== "" && process.env.SUPPLY_LOCAL_API !== "1"),
  Option.map((origin) => new URL(origin).origin),
)
// The product images: the source's public files in development, the client build's in production.
const images = new URL(import.meta.env.PROD ? "../client/art/" : "../public/art/", import.meta.url)
const missing = (error: unknown) => Predicate.hasProperty(error, "code") && error.code === "ENOENT"

export const { render, handleRequest, apiPrefixes, pages, dispose } = storefront({
  apiOrigin: deployed,
  api: Option.match(deployed, {
    onNone: () => createSupplyBackend(),
    onSome: (origin) => (request: Request) => proxyApi(request, origin),
  }),
  asset: (path) =>
    readFile(new URL(path.slice("/art/".length), images)).then(
      (bytes) => new Response(bytes),
      (error: unknown) => (missing(error) ? new Response(null, { status: 404 }) : Promise.reject(error)),
    ),
})
