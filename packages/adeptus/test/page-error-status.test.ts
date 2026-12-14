import { Effect, Option, Schema } from "effect"
import { expect, expectTypeOf, it } from "vitest"
import { Query, Route } from "../src"
import { createServerEntry } from "../src/server"
import { App, Page } from "../src/web"

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.String }) {}
const Issue = Query.define("test/issue-status", {
  args: { id: Schema.String },
  success: Schema.String,
  error: Missing,
  fetch: ({ id }) => id === "found" ? Effect.succeed(id)
    : id === "broken" ? Effect.die("internal")
    : Effect.fail(new Missing({ id })),
})
const detail = Page.define({
  path: "/issues/:id",
  params: { id: Schema.String },
  query: ({ params }) => Route.query(Issue, params),
  errorStatus: error => {
    expectTypeOf(error).toEqualTypeOf<Missing>()
    return error.id === "invalid" ? 200 : error.id === "other" ? undefined : 404
  },
  view: (page, ui) => ui.el("h1", {}, page.data),
})
const app = App.define({ pages: [detail] })
const shell = "<html><body><!--router-view--><!--router-tail--></body></html>"

it("uses a declared page error's HTTP status only on failed document loads", async () => {
  const entry = createServerEntry(app)
  for (const [id, status] of [["found", 200], ["absent", 404], ["invalid", 500], ["other", 500], ["broken", 500]] as const) {
    const response = await entry.render(new Request("https://app.test/issues/" + id), shell)
    expect(response.status).toBe(status)
    expect(await response.text()).toContain('"status":' + status)
  }
})

it("lets the server override a page's error status", async () => {
  const entry = createServerEntry(app, { status: () => Option.some(410) })
  const response = await entry.render(new Request("https://app.test/issues/absent"), shell)
  expect(response.status).toBe(410)
  await response.text()
})
