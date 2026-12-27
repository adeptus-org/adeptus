// A layout and its page that read the same query share one read of the document, even
// when it answers at once and the server's cache keeps nothing: the document ships it.
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import * as Caches from "../../src/cache"
import { ServerPayload } from "../../src/internal"
import { createServerEntry } from "../../src/server"
import { App, Page } from "../../src/web"
import { payloadText } from "../support/html"

const template = `<!doctype html><html><head></head><body><div id="root"><!--router-view--></div><!--router-tail--></body></html>`

const documentOf = (answer: (call: number) => Effect.Effect<ReadonlyArray<string>, string>) =>
  Effect.gen(function* () {
    let calls = 0
    const Names = Query.define("test/shared-first-read/Names", {
      success: Schema.Array(Schema.String),
      error: Schema.String,
      fetch: () => Effect.suspend(() => answer(++calls)),
    })
    const query = () => Route.query(Names, {})
    const home = Page.define({ path: "/", query, view: (page, ui) => ui.el("p", {}, page.data.join(", ")) })
    const shell = App.layout({
      path: "/",
      query,
      pages: [home],
      view: (page, ui) => ui.el("div", {}, ui.el("b", {}, page.data.join(", ")), ui.outlet()),
    })
    const entry = createServerEntry(App.define({ pages: [shell] }), { cache: Caches.none })
    yield* Effect.addFinalizer(() => Effect.promise(() => entry.dispose()))
    const response = yield* Effect.promise(() => entry.render(new Request("https://app.test/"), template))
    const html = yield* Effect.promise(() => response.text())
    const payload = Schema.decodeUnknownSync(Schema.fromJsonString(ServerPayload))(payloadText(html))
    return { calls, html, payload }
  })

describe("a layout and a page of one document that read the same query", () => {
  it.live.each([
    ["at once", Effect.void],
    ["after a wait", Effect.sleep("5 millis")],
  ] as const)("share one read that answers %s, and the document ships it", ([, wait]) =>
    Effect.gen(function* () {
      const { calls, html, payload } = yield* documentOf((call) => Effect.as(wait, [`answer ${call}`]))
      expect(calls).toBe(1)
      expect(html).toContain("<b>answer 1</b>")
      expect(html).toMatch(/<p[^>]*>answer 1<\/p>/)
      expect(payload.entries.map((entry) => entry.result)).toEqual([{ _tag: "Success", value: ["answer 1"] }])
    }),
  )

  it.live("share a failure that comes at once", () =>
    Effect.gen(function* () {
      const { calls } = yield* documentOf((call) => Effect.fail(`failure ${call}`))
      expect(calls).toBe(1)
    }),
  )
})
