import { Boolean as Bool, DateTime, Option, Schema } from "effect"
import {
  CartChange,
  Email,
  NetworkSettings,
  ProductSummary,
  type Profile,
  Recipient,
  type Cart,
  type Catalog,
  type Product,
} from "../domain/data.ts"
import { categoryNames, collectionNames, products } from "./fixtures.ts"
import { filterCatalog, FilterError } from "../domain/filter.ts"
import {
  applyLatency,
  bytesPerSecond,
  cookieFlags,
  delays,
  imagesName,
  isProfile,
  networkSettings,
  pacedBody,
  profileName,
  sessionCookie,
  sessionId,
} from "./network.ts"

export { serveArt, sessionCookie } from "./network.ts"

const decodeNetwork = Schema.decodeUnknownOption(NetworkSettings)
const decodeSubscription = Schema.decodeUnknownOption(Schema.Struct({ email: Email }))
const decodeRecipient = Schema.decodeUnknownOption(Recipient)
const decodeCartChange = Schema.decodeUnknownOption(CartChange)
const bySlug = new Map(products.map((p) => [p.slug, p]))
// Project once. A warm catalog can filter prices without fetching any PDP-only data.
const asSummary = Schema.decodeUnknownSync(ProductSummary)
const summaries = products.map((product) => {
  const prices = [...new Set(product.variants.map((v) => v.price ?? product.price))]
  return asSummary(prices.length > 1 ? { ...product, prices } : product)
})
const facets = (labels: Record<string, string>, field: "collection" | "category") =>
  Object.entries(labels).map(([slug, name]) => ({
    slug,
    name,
    count: products.filter((p) => p[field] === slug).length,
  }))
const all: Catalog = {
  products: summaries,
  collections: facets(collectionNames, "collection"),
  categories: facets(categoryNames, "category"),
  maxPrice: Math.max(...summaries.flatMap((product) => product.prices ?? [product.price])),
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type CartLine = Cart["lines"][number]
export interface Bag {
  get(id: string): CartLine | undefined
  set(id: string, line: CartLine): void
  delete(id: string): void
  values(): Iterable<CartLine>
}

function readBag(bag: Bag): Cart {
  const lines = Array.from(bag.values())
  return {
    lines,
    quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
    total: lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
  }
}

function giftRecipient(input: CartChange): Recipient {
  const fields = decodeRecipient({
    name: input.recipientName,
    email: input.recipientEmail,
    message: input.giftMessage || undefined,
    sendOn: input.sendOn || undefined,
  })
  if (Option.isNone(fields)) throw new HttpError(400, "Check the recipient's name, email, message and delivery date.")
  const { sendOn } = fields.value
  if (sendOn) {
    const parsed = DateTime.make(sendOn)
    const now = DateTime.nowUnsafe()
    if (
      Option.isNone(parsed) ||
      DateTime.formatIsoDateUtc(parsed.value) !== sendOn ||
      sendOn < DateTime.formatIsoDateUtc(now) ||
      sendOn > DateTime.formatIsoDateUtc(DateTime.add(now, { days: 90 }))
    ) {
      throw new HttpError(400, "Choose a delivery date within the next 90 days.")
    }
  }
  return fields.value
}

function changeLine(bag: Bag, product: Product, input: CartChange, add: boolean) {
  const { slug, quantity, variantId } = input
  const variant = product.variants.find((v) => v.id === variantId)
  if (!variant) throw new HttpError(400, "Unknown product option.")
  if (add && quantity === 0) throw new HttpError(400, "Choose at least one item.")
  const gift = product.optionName === "Value"
  // Gift lines have independent delivery instructions, even for the same denomination.
  const defaultId = slug + "/" + variantId
  const lineId = add ? (gift ? crypto.randomUUID() : defaultId) : (input.lineId ?? defaultId)
  const existing = bag.get(lineId)
  if (!add && (!existing || existing.product.slug !== slug || existing.variantId !== variantId)) {
    throw new HttpError(404, "This bag line no longer exists.")
  }
  const target = add ? quantity + (existing?.quantity ?? 0) : quantity
  if (target > variant.stock) throw new HttpError(409, `Only ${variant.stock} available in this option.`)
  const recipient = add && gift ? giftRecipient(input) : existing?.recipient
  if (target === 0) bag.delete(lineId)
  else
    bag.set(lineId, {
      product,
      variantId,
      lineId,
      quantity: target,
      unitPrice: variant.price ?? product.price,
      recipient,
    })
}

async function jsonInput(request: Request) {
  try {
    return (await request.json()) as unknown
  } catch {
    throw new HttpError(400, "A JSON request body is required.")
  }
}

export interface CartOperation {
  input: CartChange
  add: boolean
}

type CartResult = { status: number; data: Cart | { error: string } }
type CartHandler = (id: string, operation?: CartOperation) => CartResult | Promise<CartResult>

/** The read, stock check and write form a single synchronous turn in either storage implementation. */
export function handleCart(bag: Bag, operation?: CartOperation): CartResult {
  if (operation) {
    const product = bySlug.get(operation.input.slug)
    if (!product) return { status: 404, data: { error: "Product not found." } }
    try {
      changeLine(bag, product, operation.input, operation.add)
    } catch (error) {
      if (error instanceof HttpError) return { status: error.status, data: { error: error.message } }
      throw error
    }
  }
  return { status: 200, data: readBag(bag) }
}

function memoryCarts(): CartHandler {
  const bags = new Map<string, Map<string, CartLine>>()
  return (id, operation) => {
    const bag = bags.get(id) ?? new Map<string, CartLine>()
    const result = handleCart(bag, operation)
    if (bag.size) bags.set(id, bag)
    else bags.delete(id)
    return result
  }
}

export function createSupplyBackend({
  carts = memoryCarts(),
  defaultProfile = "fast",
}: {
  carts?: CartHandler
  defaultProfile?: Profile
} = {}) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const { pathname: path, searchParams } = url
    const origin = request.headers.get("origin")
    if (
      (request.method === "POST" || request.method === "PATCH") &&
      ((origin !== null && origin !== url.origin) || request.headers.get("sec-fetch-site") === "cross-site")
    ) {
      return Response.json({ error: "Cross-origin submission refused." }, { status: 403 })
    }
    const incoming = request.headers.get("cookie") ?? ""
    const publicPath = path === "/api/catalog" || path.startsWith("/api/products/")
    const publicRead = publicPath && (request.method === "GET" || request.method === "OPTIONS")
    const newCookie = publicRead ? undefined : sessionCookie(incoming)
    const settings = networkSettings(incoming, defaultProfile)
    const override = publicRead ? searchParams.get("network") : null
    const profile = isProfile(override) ? override : settings.profile
    const { images } = settings
    const networkControl = path === "/api/network"
    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
    })
    if (publicRead) {
      headers.set("Access-Control-Allow-Origin", "*")
      headers.set("Timing-Allow-Origin", "*")
      headers.set("Access-Control-Expose-Headers", "Server-Timing")
      if (request.method === "OPTIONS") {
        headers.set("Access-Control-Allow-Methods", "GET")
        return new Response(null, { status: 204, headers })
      }
    }
    if (newCookie) headers.append("Set-Cookie", newCookie)
    const json = (value: unknown, status = 200) => {
      const bytes = new TextEncoder().encode(JSON.stringify(value))
      headers.set("Content-Length", String(bytes.byteLength))
      return new Response(profile === "throttled" && !networkControl ? pacedBody(bytes, request.signal) : bytes, {
        status,
        headers,
      })
    }
    try {
      if (override !== null) {
        if (!isProfile(override)) throw new HttpError(400, "Unknown network profile.")
        searchParams.delete("network")
      }
      if (networkControl) {
        let nextProfile = profile
        let nextImages = images
        if (request.method === "POST") {
          const input = decodeNetwork(await jsonInput(request))
          if (Option.isNone(input) || (input.value.profile === undefined && input.value.images === undefined)) {
            throw new HttpError(400, "Invalid network settings.")
          }
          if (input.value.profile !== undefined) {
            nextProfile = input.value.profile
            headers.append("Set-Cookie", `${profileName}=${nextProfile}; ${cookieFlags}`)
          }
          if (input.value.images !== undefined) {
            nextImages = input.value.images
            headers.append("Set-Cookie", `${imagesName}=${nextImages ? "1" : "0"}; ${cookieFlags}`)
          }
        } else if (request.method !== "GET") throw new HttpError(405, "Use GET or POST for network settings.")
        return json({
          profile: nextProfile,
          images: nextImages,
          latencyMs: delays[nextProfile],
          bytesPerSecond: nextProfile === "throttled" ? bytesPerSecond : null,
        })
      }

      await applyLatency(profile, headers, request.signal)
      if (profile === "offline") throw new HttpError(503, "The demo network is offline.")
      if (path === "/api/newsletter") {
        if (request.method !== "POST") throw new HttpError(405, "Use POST to subscribe.")
        const input = decodeSubscription(await jsonInput(request))
        if (Option.isNone(input)) throw new HttpError(400, "Enter a valid email address.")
        return json({ subscribed: true })
      }
      if (path === "/api/catalog" && request.method === "GET") {
        const response = json(filterCatalog(all, searchParams))
        // Keep the complete catalog for local projections. Each facet still needs a live confirmation.
        response.headers.set(
          "Cache-Control",
          Bool.match(searchParams.size === 0, {
            onTrue: () => "private, max-age=30",
            onFalse: () => "private, no-store",
          }),
        )
        return response
      }
      if (path.startsWith("/api/products/") && request.method === "GET") {
        const product = bySlug.get(path.slice("/api/products/".length))
        if (!product) throw new HttpError(404, "Product not found.")
        return json(product)
      }
      if (path !== "/api/cart") throw new HttpError(404, "Endpoint not found.")
      const id = sessionId(newCookie ?? incoming)!
      let operation: CartOperation | undefined
      if (request.method !== "GET") {
        if (request.method !== "POST" && request.method !== "PATCH")
          throw new HttpError(405, "Use GET, POST or PATCH for the bag.")
        const parsed = decodeCartChange(await jsonInput(request))
        if (Option.isNone(parsed)) throw new HttpError(400, "Invalid bag change.")
        operation = { input: parsed.value, add: request.method === "POST" }
      }
      request.signal.throwIfAborted()
      const result = await carts(id, operation)
      return json(result.data, result.status)
    } catch (error) {
      if (error instanceof HttpError || error instanceof FilterError)
        return json({ error: error.message }, error.status)
      throw error
    }
  }
}
