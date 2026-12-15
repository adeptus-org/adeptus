// A form action sets the response's cookies and headers through ResponseHeaders, and a
// signed cookie keeps the session it starts.
import { Duration, Effect, Redacted, Schema } from "effect"
import { expect, it } from "vitest"
import { FormAction } from "../../src"
import { createServerEntry, ResponseHeaders, ServerActions, signedCookieSession, SignedSession } from "../../src/server"
import { App, Page } from "../../src/web"

const origin = "https://app.test"
const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"
const signIn = FormAction.define({
  input: Schema.Struct({ user: Schema.String }),
  success: Schema.Boolean,
  error: Schema.Never,
})
const signOut = FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.Never })
const home = Page.define({ path: "/", actions: { signIn, signOut }, view: (_, ui) => ui.el("form", {}) })
const app = App.define({ pages: [home] })
const actions = ServerActions.forPage(home, {
  signIn: ({ input }) =>
    Effect.gen(function* () {
      const session = yield* SignedSession
      yield* Effect.orDie(session.signIn(input.user))
      yield* Effect.orDie((yield* ResponseHeaders).append("x-signed-in", input.user))
      return true
    }),
  signOut: () => Effect.as(Effect.orDie(Effect.flatMap(SignedSession, (session) => session.signOut)), true),
})
const secret = Redacted.make("a-secret-of-at-least-thirty-two-characters")
const entryWith = (maxAge: Duration.Input) =>
  createServerEntry(app, {
    actions,
    requestLayer: () => signedCookieSession({ name: "sid", secret, maxAge }),
  })
const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(origin + "/", { method: "POST", headers: { origin, ...headers }, body: new URLSearchParams(body) })
const identityOf = async (entry: ReturnType<typeof entryWith>, cookie: string) => {
  const html = await (await entry.render(new Request(origin + "/", { headers: { cookie } }), shell)).text()
  return /"identity":"([^"]*)"/.exec(html)?.[1]
}

it("sets a signed session cookie from an action and reads it back on the next request", async () => {
  const entry = entryWith("1 hour")
  const response = await entry.handleRequest(post({ intent: "signIn", user: "alice" }))
  expect(response?.status).toBe(303)
  expect(response?.headers.get("x-signed-in")).toBe("alice")
  const [set] = response?.headers.getSetCookie() ?? []
  expect(set).toMatch(/^sid=[^;]+; Max-Age=3600; Path=\/; HttpOnly; Secure; SameSite=Lax/)
  const cookie = set.split(";")[0]
  expect(await identityOf(entry, cookie)).toBe("alice")
  // A cookie whose identity was changed no longer matches its signature.
  const [, value] = cookie.split("=")
  const [body, mac] = decodeURIComponent(value).split(".")
  const forged = btoa(atob(body.replace(/-/g, "+").replace(/_/g, "/")).replace("alice", "mallo")).replace(/=+$/, "")
  expect(await identityOf(entry, "sid=" + encodeURIComponent(forged + "." + mac))).toBe("")
  const out = await entry.handleRequest(post({ intent: "signOut" }, { cookie }))
  expect(out?.headers.getSetCookie()[0]).toMatch(/^sid=; Max-Age=0; Path=\/; Expires=Thu, 01 Jan 1970/)
  // The same-origin check still runs before any action.
  expect(
    (await entry.handleRequest(post({ intent: "signIn", user: "eve" }, { origin: "https://evil.test" })))?.status,
  ).toBe(403)
  await entry.dispose()
})

it("refuses an expired cookie, the framework's own headers and a short secret", async () => {
  const entry = entryWith("0 millis")
  const [set] = (await entry.handleRequest(post({ intent: "signIn", user: "alice" })))?.headers.getSetCookie() ?? []
  expect(await identityOf(entry, set.split(";")[0])).toBe("")
  const refused = await Effect.runPromise(
    Effect.flip(
      Effect.flatMap(ResponseHeaders, (headers) => headers.append("Location", "/elsewhere")).pipe(
        Effect.provideServiceEffect(
          ResponseHeaders,
          Effect.map((await import("../../src/server/ResponseHeaders")).make, ({ service }) => service),
        ),
      ),
    ),
  )
  expect(refused._tag).toBe("ReservedHeader")
  const weak = createServerEntry(app, {
    actions,
    requestLayer: () => signedCookieSession({ name: "sid", secret: Redacted.make("short"), maxAge: "1 hour" }),
  })
  expect((await weak.handleRequest(post({ intent: "signIn", user: "alice" })))?.status).toBe(500)
})
