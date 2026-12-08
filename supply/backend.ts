import { DateTime, Effect, Option, Schema } from "effect"
import { CartChange, Email, NetworkSettings, ProductSummary, Profile, Recipient, type Cart, type Catalog, type Product } from "./data.ts"
import { categoryNames, collectionNames, products } from "./fixtures.ts"
import { filterCatalog, FilterError } from "./filter.ts"

const sessionName = "sy_bag"
const profileName = "sy_network"
const imagesName = "sy_images"
const cookieFlags = "Path=/; HttpOnly; SameSite=Lax"
const delays: Record<Profile, number> = { fast: 35, slow: 1200, throttled: 300, offline: 100 }
const bytesPerSecond = 4096
const chunkSize = 512
const decodeProfile = Schema.decodeUnknownOption(Profile)
const decodeNetwork = Schema.decodeUnknownOption(NetworkSettings)
const decodeSubscription = Schema.decodeUnknownOption(Schema.Struct({ email: Email }))
const decodeRecipient = Schema.decodeUnknownOption(Recipient)
const decodeCartChange = Schema.decodeUnknownOption(CartChange)
const isSession = Schema.is(Schema.String.check(Schema.isUUID(4)))
const bySlug = new Map(products.map((p) => [p.slug, p]))
// Project once. A warm catalog can filter prices without fetching any PDP-only data.
const asSummary = Schema.decodeUnknownSync(ProductSummary)
const summaries = products.map(product => {
  const prices = [...new Set(product.variants.map(v => v.price ?? product.price))]
  return asSummary(prices.length > 1 ? { ...product, prices } : product)
})
const facets = (labels: Record<string, string>, field: "collection" | "category") =>
  Object.entries(labels).map(([slug, name]) => ({ slug, name, count: products.filter((p) => p[field] === slug).length }))
const all: Catalog = {
  products: summaries,
  collections: facets(collectionNames, "collection"),
  categories: facets(categoryNames, "category"),
  maxPrice: Math.max(...summaries.flatMap(product => product.prices ?? [product.price])),
}

function cookieValue(cookies: string, name: string): string | undefined {
  const entry = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="))
  return entry?.slice(name.length + 1)
}

function networkSettings(cookies: string) {
  const profile = Option.getOrElse(decodeProfile(cookieValue(cookies, profileName)), () => "fast" as const)
  return { profile, images: cookieValue(cookies, imagesName) === "1" }
}

/** The document handler establishes the cookie before issuing parallel SSR reads. */
export function sessionCookie(cookies: string): string | undefined {
  return isSession(cookieValue(cookies, sessionName)) ? undefined : `${sessionName}=${crypto.randomUUID()}; ${cookieFlags}`
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return Effect.runPromise(Effect.sleep(ms), { signal })
}

function pacedBody(bytes: Uint8Array, requestSignal: AbortSignal) {
  let offset = 0
  const lifecycle = new AbortController()
  const signal = AbortSignal.any([requestSignal, lifecycle.signal])
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = bytes.subarray(offset, offset + chunkSize)
      await delay(next.byteLength * 1000 / bytesPerSecond, signal)
      signal.throwIfAborted()
      controller.enqueue(next)
      offset += next.byteLength
      if (offset === bytes.byteLength) controller.close()
    },
    cancel() { lifecycle.abort() },
  })
}

async function applyLatency(profile: Profile, headers: Headers, signal: AbortSignal) {
  headers.set("Server-Timing", `simulated;dur=${delays[profile]}`)
  await delay(delays[profile], signal)
  signal.throwIfAborted()
}

/** Serve the original bytes through the same response delay and per-response bandwidth model as the API. */
export async function serveArt(request: Request, bytes: Uint8Array): Promise<Response> {
  const { profile, images } = networkSettings(request.headers.get("cookie") ?? "")
  const headers = new Headers({
    "Content-Type": "image/webp", "Cache-Control": "private, no-store", "Vary": "Cookie",
  })
  if (images) {
    await applyLatency(profile, headers, request.signal)
    if (profile === "offline") return new Response(null, { status: 503, headers })
  }
  headers.set("Content-Length", String(bytes.byteLength))
  if (request.method === "HEAD") return new Response(null, { headers })
  const body = images && profile === "throttled" ? pacedBody(bytes, request.signal) : bytes.slice()
  return new Response(body, { headers })
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type CartLine = Cart["lines"][number]
type Bag = Map<string, CartLine>

function readBag(bag: Bag | undefined): Cart {
  const lines = Array.from(bag?.values() ?? [])
  return {
    lines,
    quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
    total: lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
  }
}

function giftRecipient(input: CartChange): Recipient {
  const fields = decodeRecipient({
    name: input.recipientName, email: input.recipientEmail,
    message: input.giftMessage || undefined, sendOn: input.sendOn || undefined,
  })
  if (Option.isNone(fields)) throw new HttpError(400, "Check the recipient's name, email, message and delivery date.")
  const { sendOn } = fields.value
  if (sendOn) {
    const parsed = DateTime.make(sendOn)
    const now = DateTime.nowUnsafe()
    if (Option.isNone(parsed) || DateTime.formatIsoDateUtc(parsed.value) !== sendOn ||
      sendOn < DateTime.formatIsoDateUtc(now) || sendOn > DateTime.formatIsoDateUtc(DateTime.add(now, { days: 90 }))) {
      throw new HttpError(400, "Choose a delivery date within the next 90 days.")
    }
  }
  return fields.value
}

function changeLine(bag: Bag, product: Product, input: CartChange, add: boolean) {
  const { slug, quantity, variantId } = input
  const variant = product.variants.find(v => v.id === variantId)
  if (!variant) throw new HttpError(400, "Unknown product option.")
  if (add && quantity === 0) throw new HttpError(400, "Choose at least one item.")
  const gift = product.optionName === "Value"
  // Gift lines have independent delivery instructions, even for the same denomination.
  const defaultId = slug + "/" + variantId
  const lineId = add ? (gift ? crypto.randomUUID() : defaultId) : input.lineId ?? defaultId
  const existing = bag.get(lineId)
  if (!add && (!existing || existing.product.slug !== slug || existing.variantId !== variantId)) {
    throw new HttpError(404, "This bag line no longer exists.")
  }
  const target = add ? quantity + (existing?.quantity ?? 0) : quantity
  if (target > variant.stock) throw new HttpError(409, `Only ${variant.stock} available in this option.`)
  const recipient = add && gift ? giftRecipient(input) : existing?.recipient
  if (target === 0) bag.delete(lineId)
  else bag.set(lineId, { product, variantId, lineId, quantity: target, unitPrice: variant.price ?? product.price, recipient })
}

async function jsonInput(request: Request) {
  try { return await request.json() as unknown }
  catch { throw new HttpError(400, "A JSON request body is required.") }
}

/** Mount once per server. The read, stock check and write form a single synchronous turn. */
export function createSupplyBackend() {
  const bags = new Map<string, Bag>()
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const { pathname: path, searchParams } = url
    const incoming = request.headers.get("cookie") ?? ""
    const newCookie = sessionCookie(incoming)
    const sessionId = cookieValue(newCookie ?? incoming, sessionName)!
    const { profile, images } = networkSettings(incoming)
    const networkControl = path === "/api/network"
    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Vary": "Cookie",
    })
    if (newCookie) headers.append("Set-Cookie", newCookie)
    const json = (value: unknown, status = 200) => {
      const bytes = new TextEncoder().encode(JSON.stringify(value))
      headers.set("Content-Length", String(bytes.byteLength))
      return new Response(profile === "throttled" && !networkControl ? pacedBody(bytes, request.signal) : bytes, { status, headers })
    }
    try {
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
        return json({ profile: nextProfile, images: nextImages, latencyMs: delays[nextProfile], bytesPerSecond: nextProfile === "throttled" ? bytesPerSecond : null })
      }

      await applyLatency(profile, headers, request.signal)
      if (profile === "offline") throw new HttpError(503, "The demo network is offline.")
      if (path === "/api/newsletter") {
        if (request.method !== "POST") throw new HttpError(405, "Use POST to subscribe.")
        const input = decodeSubscription(await jsonInput(request))
        if (Option.isNone(input)) throw new HttpError(400, "Enter a valid email address.")
        return json({ subscribed: true })
      }
      if (path === "/api/catalog" && request.method === "GET") return json(filterCatalog(all, searchParams))
      if (path.startsWith("/api/products/") && request.method === "GET") {
        const product = bySlug.get(path.slice("/api/products/".length))
        if (!product) throw new HttpError(404, "Product not found.")
        return json(product)
      }
      if (path !== "/api/cart") throw new HttpError(404, "Endpoint not found.")
      if (request.method === "GET") return json(readBag(bags.get(sessionId)))
      if (request.method !== "POST" && request.method !== "PATCH") throw new HttpError(405, "Use GET, POST or PATCH for the bag.")
      const parsed = decodeCartChange(await jsonInput(request))
      if (Option.isNone(parsed)) throw new HttpError(400, "Invalid bag change.")
      request.signal.throwIfAborted()
      const product = bySlug.get(parsed.value.slug)
      if (!product) throw new HttpError(404, "Product not found.")
      const bag = bags.get(sessionId) ?? new Map<string, CartLine>()
      changeLine(bag, product, parsed.value, request.method === "POST")
      if (bag.size) bags.set(sessionId, bag)
      else bags.delete(sessionId)
      return json(readBag(bag))
    } catch (error) {
      if (error instanceof HttpError || error instanceof FilterError) return json({ error: error.message }, error.status)
      throw error
    }
  }
}
