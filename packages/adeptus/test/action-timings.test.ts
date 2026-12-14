import { Context, Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { FormAction } from "../src"
import { header, limit, timingFrom } from "../src/core/journal/ActionTiming"
import { actionMediaType } from "../src/core/route/FormAction"
import { createServerEntry, ServerActions } from "../src/server"
import { eligible, localHost, observe } from "../src/vite/ActionTimings"
import { App, Page } from "../src/web"

const origin = "http://localhost:5173"
const socket = { remoteAddress: "127.0.0.1", localAddress: "127.0.0.1", localPort: 5173 }
function post(name = "private", headers: Record<string, string> = {}) {
  return new Request(origin + "/edit?hidden=private", {
    method: "POST",
    headers: { origin, host: "localhost:5173", cookie: "sid=private", accept: actionMediaType, [header]: "1", "sec-fetch-site": "same-origin", ...headers },
    body: new URLSearchParams({ name, intent: "save" }),
  })
}

it("requires a local socket, matching port, explicit request and same origin", () => {
  expect(eligible(post(), { socket })).toBe(true)
  const rejected: Array<Record<string, string>> = [
    { [header]: "0" }, { origin: "" }, { origin: "https://other.test" }, { host: "other.test" },
    { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "" }, { accept: "text/html" },
    { forwarded: "for=localhost" }, { "x-forwarded-host": "localhost" }, { via: "1.1 test" },
  ]
  for (const headers of rejected) expect(eligible(post("name", headers), { socket })).toBe(false)
  for (const changes of [{ localPort: 5174 }, { remoteAddress: "192.0.2.4" }, { localAddress: "192.0.2.4" }]) {
    expect(eligible(post(), { socket: { ...socket, ...changes } })).toBe(false)
  }
  for (const host of [true, "0.0.0.0", "::", "dev.local", "localhost.example.com"]) expect(localHost(host)).toBe(false)
})

it("discards malformed, oversized or non-numeric timing metadata", () => {
  const phase = { phase: "handler", startMs: 0, durationMs: 1 }
  const encode = (part: object) => JSON.stringify({ totalMs: 1, phases: [{ ...phase, ...part }] })
  expect(timingFrom(encode({}))?.phases).toEqual([phase])
  for (const raw of [
    undefined, null, "not json", "1".repeat(4097), encode({ phase: "private" }), encode({ sql: "private" }),
    encode({ durationMs: -1 }), encode({ startMs: 20 }), encode({ durationMs: "1" }),
    JSON.stringify({ totalMs: 5, phases: Array(limit + 1).fill(phase) }),
  ]) expect(timingFrom(raw ?? null)).toBeUndefined()
})

class User extends Context.Service<User, string>()("private/Account") {}
const editor = Page.define({
  path: "/edit",
  guard: () => Effect.flatMap(User, name => name === "blocked" ? Effect.fail("private") : Effect.void),
  actions: { save: FormAction.define({ input: Schema.Struct({ name: Schema.NonEmptyString }), success: Schema.Boolean, error: Schema.String }) },
  view: (_, ui) => ui.el("form", {}),
})
const app = App.define({ pages: [editor] })
const entry = createServerEntry(app, {
  actions: ServerActions.forPage(editor, {
    save: ({ input }) => Effect.flatMap(User, name =>
      ServerActions.measure(name === "second" ? "external" : "database",
        input.name === "refused" ? Effect.fail("private") : Effect.succeed(true))),
  }),
  requestLayer: request => Layer.succeed(User, request.headers.get("x-test") ?? "private"),
})

async function inspect(request: Request) {
  const finish = observe(request)
  const response = (await entry.handleRequest(request))!
  finish(response)
  const raw = response.headers.get(header)
  expect(raw).not.toMatch(/private|name|cookie|edit|account|save|query|refused|hidden/i)
  expect(response.headers.get("cache-control")).toContain("no-store")
  const timing = timingFrom(raw)!
  return { status: response.status, phases: timing.phases.map(part => part.phase) }
}

it("correlates each response independently and only describes work that ran", async () => {
  // HTTP headers alone cannot activate the observer in a standalone entry.
  expect((await entry.handleRequest(post()))?.headers.has(header)).toBe(false)
  const [ok, failed, denied, invalid, malformed] = await Promise.all([
    inspect(post()), inspect(post("refused", { "x-test": "second" })),
    inspect(post("private", { "x-test": "blocked" })), inspect(post("")),
    inspect(post("ignored", { "content-type": "text/plain" })),
  ])
  expect(ok).toEqual({ status: 200, phases: ["services", "match", "body", "guard", "validation", "handler", "database", "encode", "release"] })
  expect(failed).toEqual({ status: 422, phases: ["services", "match", "body", "guard", "validation", "handler", "external", "encode", "release"] })
  expect(malformed).toEqual({ status: 400, phases: ["services", "match", "body", "release"] })
  expect(denied).toEqual({ status: 403, phases: ["services", "match", "body", "guard", "release"] })
  expect(invalid).toEqual({ status: 422, phases: ["services", "match", "body", "guard", "validation", "release"] })
})
