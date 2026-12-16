import { Effect, Match, Option, Schema } from "effect"
import { HttpApiError, HttpApiSchema } from "effect/http-api"
import { describe, expect, it } from "vitest"
import { FormAction, Query, Route } from "../../src"
import { createServerEntry, ServerActions } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { App, Page } from "../../src/web"
import { payloadText } from "../support/html"

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.String }, { httpApiStatus: 404 }) {}
class Stale extends Schema.TaggedError<Stale>()("Stale", { id: Schema.String }) {}
class Busy extends Schema.TaggedError<Busy>()("Busy", { seconds: Schema.Number }) {}
/** One class, two statuses: the member a value is says it, before the union's own. */
const Throttled = Schema.Union([
  Busy.check(Schema.makeFilter((busy) => busy.seconds > 60)).annotate({ httpApiStatus: 503 }),
  Busy.annotate({ httpApiStatus: 429 }),
])
const IssueError = Schema.Union([Missing, Stale, Throttled, HttpApiError.Gone])

class Issue extends Query.Service<Issue>()("test/issue-status", {
  args: { id: Schema.String },
  success: Schema.String,
  error: IssueError,
}) {}
const issues = Issue.toLayer(({ id }) =>
  Match.value(id).pipe(
    Match.when("found", () => Effect.succeed(id)),
    Match.when("absent", () => Effect.fail(new Missing({ id }))),
    Match.when("stale", () => Effect.fail(new Stale({ id }))),
    Match.when("busy", () => Effect.fail(new Busy({ seconds: 5 }))),
    Match.when("down", () => Effect.fail(new Busy({ seconds: 600 }))),
    Match.when("gone", () => Effect.fail(new HttpApiError.Gone())),
    Match.orElse(() => Effect.die("internal")),
  ),
)
const endpoint = Query.endpoint(Issue, { path: "/_data/issue", onTransportError: () => new Stale({ id: "" }) })

const detail = Page.define({
  path: "/issues/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(Issue, params),
  view: (page, ui) => ui.el("h1", {}, page.data),
})
const app = App.define({ pages: [detail] })
const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"
const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))
const origin = "https://app.test"

const cases = [
  ["found", 200],
  ["absent", 404],
  ["stale", 422],
  ["busy", 429],
  ["down", 503],
  ["gone", 410],
  ["broken", 500],
] as const

describe("a declared error's HTTP status", () => {
  const entry = createServerEntry(app, { queries: [endpoint], requestLayer: () => issues })

  it.each(cases)("answers the document of %s with %i, in its payload too", async (id, status) => {
    const response = await entry.render(new Request(origin + "/issues/" + id), shell)
    expect(response.status).toBe(status)
    expect(payload(payloadText(await response.text())).status).toBe(status)
  })

  it.each(cases)("answers the query endpoint of %s with %i", async (id, status) => {
    const url = origin + "/_data/issue?" + new URLSearchParams({ args: JSON.stringify({ id }) })
    const response = await entry.handleRequest(new Request(url))
    expect(response?.status).toBe(status)
  })

  it("answers a form action's refusal with its error's status, native or enhanced", async () => {
    const save = FormAction.define({
      input: Schema.Struct({ id: Schema.String }),
      success: Schema.String,
      error: IssueError,
    })
    const editor = Page.define({ path: "/edit", actions: { save }, view: (_, ui) => ui.el("form", { method: "post" }) })
    const actions = ServerActions.forPage(editor, {
      save: ({ input }) =>
        Match.value(input.id).pipe(
          Match.when("absent", () => Effect.fail(new Missing({ id: input.id }))),
          Match.when("stale", () => Effect.fail(new Stale({ id: input.id }))),
          Match.when("busy", () => Effect.fail(new Busy({ seconds: 5 }))),
          Match.when("down", () => Effect.fail(new Busy({ seconds: 600 }))),
          Match.when("gone", () => Effect.fail(new HttpApiError.Gone())),
          Match.when("found", () => Effect.succeed("saved")),
          Match.orElse(() => Effect.die("internal")),
        ),
    })
    const forms = createServerEntry(App.define({ pages: [editor] }), { actions })
    const post = (id: string, accept?: string) =>
      forms.handleRequest(
        new Request(origin + "/edit", {
          method: "POST",
          headers: { origin, ...(accept ? { accept } : {}) },
          body: new URLSearchParams({ intent: "save", id }),
        }),
      )
    for (const [id, status] of cases.filter(([id]) => id !== "found")) {
      expect((await post(id, "application/vnd.adeptus.action+json"))?.status, id).toBe(status)
      expect((await post(id))?.status, id).toBe(status)
    }
  })

  it("answers a layout's declared failure with its load.error's status", async () => {
    const layout = App.layout({
      path: "/issues",
      pages: [detail],
      ssr: true,
      load: {
        success: Schema.Never,
        error: Schema.Literal("locked").pipe(HttpApiSchema.status(423)),
        run: () => Effect.fail("locked" as const),
      },
      view: (_, ui) => ui.outlet(),
    })
    const locked = createServerEntry(App.define({ pages: [layout] }), { requestLayer: () => issues })
    const response = await locked.render(new Request(origin + "/issues/found"), shell)
    expect(response.status).toBe(423)
    expect(payload(payloadText(await response.text()))).toMatchObject({
      status: 423,
      routeId: "layout:/issues",
      entries: [{ result: { _tag: "Failure", error: "locked" } }],
    })
  })

  it("answers a failure rejected by the error schema at runtime with 500", async () => {
    const page = Page.define({
      path: "/plain",
      ssr: true,
      load: { success: Schema.String, error: Schema.NonEmptyString, run: () => Effect.fail("") },
      view: (_, ui) => ui.el("p", {}),
    })
    const plain = createServerEntry(App.define({ pages: [page] }))
    expect((await plain.render(new Request(origin + "/plain"), shell)).status).toBe(500)
  })

  it("lets the server's status option override it", async () => {
    const overridden = createServerEntry(app, { requestLayer: () => issues, status: () => Option.some(410) })
    const response = await overridden.render(new Request(origin + "/issues/absent"), shell)
    expect(response.status).toBe(410)
    expect(payload(payloadText(await response.text())).status).toBe(410)
  })
})

describe("an error status outside 400 to 599", () => {
  const refused = (api: string) =>
    expect.objectContaining({ _tag: "InvalidDeclaration", api, reason: "invalid-error-status" })

  it.each([200, 302, 600, 401.5])("refuses %s where the error is declared", (status) => {
    const error = Schema.String.annotate({ httpApiStatus: status })
    const member = Schema.Union([Missing, Schema.Literal("x").pipe(HttpApiSchema.status(status))])
    expect(() =>
      Query.define("test/bad-status", { success: Schema.String, error, fetch: () => Effect.succeed("") }),
    ).toThrow(refused("Query.define"))
    expect(() => Query.Service<never>()("test/bad-member", { success: Schema.String, error: member })).toThrow(
      refused("Query.Service"),
    )
    expect(() => FormAction.define({ input: Schema.Struct({}), success: Schema.String, error })).toThrow(
      refused("FormAction.define"),
    )
    expect(() =>
      Route.define({
        id: "bad-status",
        ssr: true,
        load: { success: Schema.String, error: error, run: () => Effect.succeed("") },
      }),
    ).toThrow(refused("Route.define"))
  })

  it.each([400, 404, 599])("accepts %i", (status) => {
    const error = Schema.String.annotate({ httpApiStatus: status })
    expect(() => FormAction.define({ input: Schema.Struct({}), success: Schema.String, error })).not.toThrow()
  })
})
