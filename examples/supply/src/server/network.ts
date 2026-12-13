import { Effect, Schema } from "effect"
import { Profile } from "../domain/data.ts"

const sessionName = "sy_bag"
export const profileName = "sy_network"
export const imagesName = "sy_images"
export const cookieFlags = "Path=/; HttpOnly; SameSite=Lax"
export const delays: Record<Profile, number> = { real: 0, fast: 35, slow: 1200, throttled: 300, offline: 100 }
export const bytesPerSecond = 4096
const chunkSize = 512
export const isProfile = Schema.is(Profile)
const isSession = Schema.is(Schema.String.check(Schema.isUUID(4)))

function cookieValue(cookies: string, name: string): string | undefined {
  const entry = cookies
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + "="))
  return entry?.slice(name.length + 1)
}

export function supplyCookies(cookies: string): string {
  return [sessionName, profileName, imagesName]
    .flatMap((name) => {
      const value = cookieValue(cookies, name)
      return value === undefined ? [] : [name + "=" + value]
    })
    .join("; ")
}

export function sessionId(cookies: string) {
  return cookieValue(cookies, sessionName)
}

export function networkSettings(cookies: string, defaultProfile: Profile = "fast") {
  const value = cookieValue(cookies, profileName)
  const profile = isProfile(value) ? value : defaultProfile
  return { profile, images: cookieValue(cookies, imagesName) === "1" }
}

/** The document handler establishes the cookie before issuing parallel SSR reads. */
export function sessionCookie(cookies: string): string | undefined {
  return isSession(cookieValue(cookies, sessionName))
    ? undefined
    : `${sessionName}=${crypto.randomUUID()}; ${cookieFlags}`
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return Effect.runPromise(Effect.sleep(ms), { signal })
}

export function pacedBody(bytes: Uint8Array, requestSignal: AbortSignal) {
  let offset = 0
  const lifecycle = new AbortController()
  const signal = AbortSignal.any([requestSignal, lifecycle.signal])
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = bytes.subarray(offset, offset + chunkSize)
      await delay((next.byteLength * 1000) / bytesPerSecond, signal)
      signal.throwIfAborted()
      controller.enqueue(next)
      offset += next.byteLength
      if (offset === bytes.byteLength) controller.close()
    },
    cancel() {
      lifecycle.abort()
    },
  })
}

export async function applyLatency(profile: Profile, headers: Headers, signal: AbortSignal) {
  headers.set("Server-Timing", `simulated;dur=${delays[profile]}`)
  if (delays[profile] > 0) await delay(delays[profile], signal)
  signal.throwIfAborted()
}

/** Serve the original bytes through the same response delay and per-response bandwidth model as the API. */
export async function serveArt(
  request: Request,
  bytes: Uint8Array,
  defaultProfile: Profile = "fast",
): Promise<Response> {
  const { profile, images } = networkSettings(request.headers.get("cookie") ?? "", defaultProfile)
  const headers = new Headers({
    "Content-Type": "image/webp",
    "Cache-Control": "private, no-store",
    Vary: "Cookie",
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
