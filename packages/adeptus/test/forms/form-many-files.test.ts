// A form's schema sees every value of a name sent more than once, and its files: on
// the server, for a native or an enhanced POST, and in the browser before it posts.
import { Effect, Layer, Schema } from "effect"
import { expect, expectTypeOf, it, vi } from "@effect/vitest"
import { FormAction, Router } from "../../src"
import * as Navigation from "../../src/navigation"
import { createServerEntry, ServerActions } from "../../src/server"
import { App, Page } from "../../src/web"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const post = FormAction.define({
  input: Schema.Struct({
    title: Schema.String,
    tags: FormAction.many(Schema.String),
    photos: FormAction.many(Schema.File),
  }),
  success: Schema.String,
  error: Schema.Never,
})
const editor = Page.define({
  path: "/posts",
  actions: { post },
  view: (page, ui) => ui.el("button", page.intent("post"), "Post"),
})
const app = App.define({ pages: [editor] })
const origin = "https://posts.test"
const saved: Array<{ readonly tags: ReadonlyArray<string>; readonly photos: ReadonlyArray<string> }> = []
const entry = createServerEntry(app, {
  actions: [
    ServerActions.bind(editor, "post", ({ input }) => {
      expectTypeOf(input.tags).toEqualTypeOf<ReadonlyArray<string>>()
      expectTypeOf(input.photos).toEqualTypeOf<ReadonlyArray<File>>()
      saved.push({ tags: input.tags, photos: input.photos.map((photo) => photo.name + ":" + photo.size) })
      return Effect.succeed(input.title)
    }),
  ],
})
const form = (tags: ReadonlyArray<string>, photos: ReadonlyArray<File>) => {
  const data = new FormData()
  data.set("intent", "post")
  data.set("title", "Trip")
  for (const tag of tags) data.append("tags", tag)
  for (const photo of photos) data.append("photos", photo)
  return data
}

it("decodes repeated names and files on a native POST", async () => {
  saved.length = 0
  const photo = new File(["abc"], "a.jpg", { type: "image/jpeg" })
  const send = (data: FormData) =>
    entry.handleRequest(new Request(origin + "/posts", { method: "POST", headers: { origin }, body: data }))
  expect((await send(form(["sea", "sun"], [photo, new File(["de"], "b.jpg")])))?.status).toBe(303)
  expect((await send(form(["sea"], [photo])))?.status).toBe(303)
  expect((await send(form([], [])))?.status).toBe(303)
  expect(saved).toEqual([
    { tags: ["sea", "sun"], photos: ["a.jpg:3", "b.jpg:2"] },
    { tags: ["sea"], photos: ["a.jpg:3"] },
    { tags: [], photos: [] },
  ])
})

it.effect("sends the same fields from the browser's router", () =>
  Effect.gen(function* () {
    saved.length = 0
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
          const request = new Request(url, init)
          request.headers.set("origin", origin)
          return entry.handleRequest(request)!
        }),
      ),
      (transport) => Effect.sync(() => transport.mockRestore()),
    )
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: app.tree })
      yield* router.firstScreen
      yield* router.submit("/posts", form(["a", "b"], [new File(["xyz"], "c.png")]))
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory(origin + "/posts"))),
    )
    expect(saved).toEqual([{ tags: ["a", "b"], photos: ["c.png:3"] }])
  }),
)
