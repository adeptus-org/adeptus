import { afterEach, expect, it, vi } from "vite-plus/test"
import { Schema } from "effect"
import { HttpRouter } from "effect/http"
import { Policy, Report, Sample, attemptHeader, issuedHeader, prefix } from "../src/cache/catalog"
import { evidence } from "../src/cache/evidence"
import { cacheRoutes } from "../src/cache/server"

const lab = async () => {
  const router = HttpRouter.toWebHandler(cacheRoutes(), { disableLogger: true })
  const api = (path: string, method = "GET", headers: Record<string, string> = {}) =>
    router.handler(new Request(`http://orbit.test${prefix}${path}`, { method, headers }))
  const initial = Schema.decodeUnknownSync(Report)(await (await api("", "POST")).json())
  const base = "/" + initial.id
  let latest = crypto.randomUUID()
  const probe = (path: string, headers: Record<string, string>) => {
    latest = crypto.randomUUID()
    return api(base + path, "GET", { [attemptHeader]: latest, ...headers })
  }
  const read = (policy: Policy, headers: Record<string, string> = {}) => probe("/browser/" + policy, headers)
  const proxy = (policy: Policy, language = "es", directive = "") =>
    probe("/proxy/" + policy, { "accept-language": language, "cache-control": directive })
  const observe = async (token: string) =>
    Schema.decodeUnknownSync(Report)(await (await api(base, "GET", { [attemptHeader]: token })).json())
  const report = () => observe(latest)
  const command = (op: string) => api(base + "/" + op, "POST")
  const create = async () => Schema.decodeUnknownSync(Report)(await (await api("", "POST")).json())
  return { initial, read, command, proxy, report, observe, attempt: () => latest, create, dispose: router.dispose }
}
const sample = async (response: Response) => Schema.decodeUnknownSync(Sample)(await response.json())
const outcome = (response: Response) => response.headers.get("x-orbit-proxy")
afterEach(() => vi.useRealTimers())

it("checks each browser policy at the actual HTTP boundary and rejects unknown commands", async ({
  onTestFinished,
}) => {
  const { read, report, command, dispose } = await lab()
  onTestFinished(dispose)
  for (const policy of Policy.literals) {
    const result = await read(policy)
    expect(result.status).toBe(200)
    const name = policy === "expires" ? "expires" : policy === "heuristic" ? "last-modified" : "cache-control"
    expect(result.headers.get(name)).toBeTruthy()
  }
  expect(await report()).toMatchObject({ reads: Policy.literals.length, version: 1 })
  expect((await command("bypass")).status).toBe(404)
  expect((await read("no-store")).headers.get("etag")).toBeNull()
})

it("gives entity tags precedence over dates and preserves the immutable capture", async ({ onTestFinished }) => {
  const { read, command, dispose } = await lab()
  onTestFinished(dispose)
  const first = await read("no-cache")
  const tag = String(first.headers.get("etag"))
  const modified = String(first.headers.get("last-modified"))
  const revalidated = await read("no-cache", { "if-none-match": '"unknown", W/' + tag })
  expect(revalidated.status).toBe(304)
  expect(await revalidated.text()).toBe("")
  expect((await read("modified", { "if-modified-since": modified })).status).toBe(304)
  expect((await read("no-cache", { "if-none-match": '"unknown"', "if-modified-since": modified })).status).toBe(200)
  await command("publish")
  expect((await read("modified", { "if-modified-since": modified })).status).toBe(200)
  expect((await sample(await read("no-cache", { "if-none-match": tag }))).version).toBe(2)
  expect((await sample(await read("immutable"))).version).toBe(1)
})

it("keeps sessions isolated and stores only shareable representations", async ({ onTestFinished }) => {
  const { proxy, command, report, create, dispose } = await lab()
  onTestFinished(dispose)
  expect(outcome(await proxy("s-maxage"))).toBe("MISS")
  await command("publish")
  const cached = await proxy("s-maxage")
  expect(outcome(cached)).toBe("HIT")
  expect((await sample(cached)).version).toBe(1)
  expect(await report()).toMatchObject({ reads: 1, receipt: null })
  for (const p of ["private", "no-store"] as const) {
    expect(outcome(await proxy(p))).toBe("BYPASS")
    expect(outcome(await proxy(p))).toBe("BYPASS")
  }
  expect(outcome(await proxy("vary", "es"))).toBe("MISS")
  expect((await sample(await proxy("vary", "en"))).station).toBe("North station")
  expect(outcome(await proxy("vary", "es"))).toBe("HIT")
  expect((await report()).reads).toBe(7)
  expect(await create()).toMatchObject({ version: 1, reads: 0, failed: false })
  expect((await report()).version).toBe(2)
})

it("turns 304s into cached 200s without hiding the origin's reply", async ({ onTestFinished }) => {
  const { proxy, report, dispose } = await lab()
  onTestFinished(dispose)
  for (const p of ["no-cache", "must-revalidate", "proxy-revalidate", "modified"] as const) {
    await proxy(p)
    const response = await proxy(p)
    expect(response.status).toBe(200)
    expect(outcome(response)).toBe("REVALIDATED")
    expect((await report()).receipt?.status).toBe(304)
  }
})

it("evaluates request directives and refuses stale reuse when validation is mandatory", async ({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const { proxy, report, command, dispose } = await lab()
  onTestFinished(dispose)
  expect((await proxy("public", "es", "only-if-cached")).status).toBe(504)
  expect((await report()).reads).toBe(0)
  expect(outcome(await proxy("public", "es", "no-store"))).toBe("BYPASS")
  expect(outcome(await proxy("public"))).toBe("MISS")
  expect(outcome(await proxy("public", "es", "only-if-cached"))).toBe("HIT")
  expect(outcome(await proxy("public", "es", "min-fresh=30"))).toBe("REVALIDATED")
  expect(outcome(await proxy("public", "es", "no-cache"))).toBe("REVALIDATED")
  await command("fail")
  expect((await proxy("public", "es", "no-cache")).status).toBe(503)
  await command("recover")
  expect(outcome(await proxy("heuristic"))).toBe("MISS")
  expect(outcome(await proxy("heuristic"))).toBe("HIT")
  expect(outcome(await proxy("must-understand"))).toBe("BYPASS")
  await proxy("proxy-revalidate")
  vi.setSystemTime(Date.now() + 22_000)
  expect(outcome(await proxy("public", "es", "max-stale=60"))).toBe("STALE")
  expect(outcome(await proxy("proxy-revalidate", "es", "max-stale=60"))).toBe("REVALIDATED")
  expect(outcome(await proxy("heuristic"))).toBe("REVALIDATED")
})

it("limits stale-while-revalidate and stale-if-error to their actual windows", async ({ onTestFinished }) => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const { initial, proxy, command, report, dispose } = await lab()
  onTestFinished(dispose)
  await proxy("stale-while-revalidate")
  await proxy("stale-if-error")
  await command("publish")
  vi.setSystemTime(Date.now() + 2_000)
  const stale = await proxy("stale-while-revalidate")
  expect(outcome(stale)).toBe("STALE")
  expect((await sample(stale)).version).toBe(1)
  expect(
    evidence({ target: "proxy", policy: "stale-while-revalidate", language: "es" }, initial, await report(), stale),
  ).toMatchObject({ origin: { status: 200 }, representation: "reused" })
  expect((await sample(await proxy("stale-while-revalidate"))).version).toBe(2)
  await command("fail")
  const fallback = await proxy("stale-if-error")
  expect(outcome(fallback)).toBe("STALE-IF-ERROR")
  expect((await sample(fallback)).version).toBe(1)
  expect(
    evidence({ target: "proxy", policy: "stale-if-error", language: "es" }, initial, await report(), fallback),
  ).toMatchObject({ origin: { status: 503 }, representation: "reused" })
  vi.setSystemTime(Date.now() + 32_000)
  expect((await proxy("stale-if-error")).status).toBe(503)
  await command("recover")
  expect((await sample(await proxy("stale-if-error"))).version).toBe(2)
})

it("matches interleaved origin receipts by attempt without varying the cache by token", async ({ onTestFinished }) => {
  const { initial, read, attempt, observe, report, create, dispose } = await lab()
  onTestFinished(dispose)
  const es = await read("vary", { "accept-language": "es" })
  const token = attempt()
  await read("vary", { "accept-language": "en" })
  await read("vary", { "accept-language": "es" })
  const first = await observe(token)
  const selection = { target: "browser", policy: "vary", language: "es" } as const
  expect(es.headers.get("vary")?.toLowerCase()).toBe("accept-language")
  expect(es.headers.get(issuedHeader)).toBe("1")
  expect(es.headers.get(attemptHeader)).toBeNull()
  expect(JSON.stringify(first)).not.toContain(token)
  expect(first).toMatchObject({ reads: 3, receipt: { read: 1, status: 200, ...selection } })
  expect(evidence(selection, initial, first, es)).toEqual({ origin: first.receipt, representation: "new" })
  expect(evidence({ ...selection, language: "en" }, initial, first, es).origin).toBeNull()
  expect(evidence(selection, await create(), first, es).origin).toBeNull()
  expect(evidence(selection, initial, await report(), es).representation).toBe("unobserved")
  expect((await observe(crypto.randomUUID())).receipt).toBeNull()
  await read("vary", { [attemptHeader]: "invalid" })
  expect((await observe("invalid")).receipt).toBeNull()
  for (let index = 0; index < 30; index++) await read("public")
  expect((await observe(token)).receipt).toBeNull()
})

it("separates the visible 200, cached body and matching 304 from missing origin evidence", async ({
  onTestFinished,
}) => {
  const { read, report, observe, dispose } = await lab()
  onTestFinished(dispose)
  const cached = await read("no-cache")
  const before = await report()
  const validated = await read("no-cache", { "if-none-match": String(cached.headers.get("etag")) })
  expect(validated.status).toBe(304)
  expect(validated.headers.get(issuedHeader)).toBeNull()
  const selection = { target: "browser", policy: "no-cache", language: "es" } as const
  expect(evidence(selection, before, await report(), cached)).toMatchObject({
    origin: { status: 304 },
    representation: "reused",
  })
  const missing = await observe(crypto.randomUUID())
  expect(evidence(selection, before, missing, cached)).toEqual({ origin: null, representation: "reused" })
  expect(evidence(selection, before, missing, new Response())).toEqual({ origin: null, representation: "unobserved" })
})
