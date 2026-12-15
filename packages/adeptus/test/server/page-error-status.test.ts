import { Effect, Match, Option, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "vitest"
import { Query, Route } from "../../src"
import { createServerEntry } from "../../src/server"
import { ServerPayload } from "../../src/internal"
import { App, Page } from "../../src/web"
import { payloadText } from "../support/html"

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.String }) {}
const Issue = Query.define("test/issue-status", {
  args: { id: Schema.String },
  success: Schema.String,
  error: Missing,
  fetch: ({ id }) =>
    Match.value(id).pipe(
      Match.when("found", () => Effect.succeed(id)),
      Match.when("broken", () => Effect.die("internal")),
      Match.orElse(() => Effect.fail(new Missing({ id }))),
    ),
})
const statusFor = vi.fn((id: string) =>
  Match.value(id).pipe(
    Match.when("other", () => undefined),
    Match.when("invalid", () => 200),
    Match.when("fraction", () => 401.5),
    Match.when("outside", () => 600),
    Match.when("low", () => 400),
    Match.when("high", () => 599),
    Match.orElse(() => 404),
  ),
)
const detail = Page.define({
  path: "/issues/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(Issue, params),
  errorStatus: (error) => {
    expectTypeOf(error).toEqualTypeOf<Missing>()
    return statusFor(error.id)
  },
  view: (page, ui) => ui.el("h1", {}, page.data),
})
const app = App.define({ pages: [detail] })
const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"
const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))

it.each([
  ["found", 200],
  ["absent", 404],
  ["low", 400],
  ["high", 599],
  ["fraction", 500],
  ["outside", 500],
  ["invalid", 500],
  ["other", 500],
  ["broken", 500],
] as const)("keeps HTTP and payload statuses aligned for %s", async (id, status) => {
  const entry = createServerEntry(app, { status: () => Option.none() })
  const response = await entry.render(new Request("https://app.test/issues/" + id), shell)
  expect(response.status).toBe(status)
  expect(payload(payloadText(await response.text())).status).toBe(status)
})

it("uses the failing layout for both the status and the payload codec", async () => {
  statusFor.mockClear()
  const layout = App.layout({
    path: "/issues",
    pages: [detail],
    ssr: true,
    dataSchema: Schema.Never,
    errorSchema: Schema.Literal("locked"),
    load: () => Effect.fail("locked" as const),
    errorStatus: (error) => {
      expectTypeOf(error).toEqualTypeOf<"locked">()
      return 423
    },
    view: (_, ui) => ui.outlet(),
  })
  const entry = createServerEntry(App.define({ pages: [layout] }))
  const response = await entry.render(new Request("https://app.test/issues/found"), shell)
  expect(response.status).toBe(423)
  expect(payload(payloadText(await response.text()))).toMatchObject({
    status: 423,
    routeId: "layout:/issues",
    entries: [{ result: { _tag: "Failure", error: "locked" } }],
  })
  expect(statusFor).not.toHaveBeenCalled()
})

it("lets the server override a page's error status without calling its mapping", async () => {
  statusFor.mockClear()
  const entry = createServerEntry(app, { status: () => Option.some(410) })
  const response = await entry.render(new Request("https://app.test/issues/absent"), shell)
  expect(response.status).toBe(410)
  expect(payload(payloadText(await response.text())).status).toBe(410)
  expect(statusFor).not.toHaveBeenCalled()
})
