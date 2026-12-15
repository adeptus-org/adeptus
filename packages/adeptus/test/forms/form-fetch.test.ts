// A form posts with the fetch its context gives (FormAction.Fetch), and a request that
// does not come back keeps what went wrong underneath as its cause.
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { FormAction, FormRequestError, Journal, Route, Router } from "../../src"
import type { RouterEvent } from "../../src/core/journal/Event"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const rename = FormAction.define({
  input: Schema.Struct({ title: Schema.String }),
  success: Schema.String,
  error: Schema.String,
})
const submit = rename.run({ url: new URL("https://forms.test/books"), intent: "rename", formData: new FormData() })

it.effect("posts with the fetch the context provides", () =>
  Effect.gen(function* () {
    const sent: Array<string> = []
    const fetch = async (input: URL, init: RequestInit) => {
      sent.push(init.method + " " + input.pathname)
      return Response.json(
        { _tag: "Success", value: "Comets" },
        { headers: { "content-type": "application/vnd.adeptus.action+json" } },
      )
    }
    expect(yield* submit.pipe(Effect.provideService(FormAction.Fetch, fetch))).toBe("Comets")
    expect(sent).toEqual(["POST /books"])
  }),
)

it.effect("tells the journal what the server measured of a run, once it ends", () =>
  Effect.gen(function* () {
    const timing = { totalMs: 3, phases: [{ phase: "handler", startMs: 1, durationMs: 1 }] }
    const fetch = async () =>
      Response.json(
        { _tag: "Success", value: "Comets" },
        {
          headers: {
            "content-type": "application/vnd.adeptus.action+json",
            "x-adeptus-action-timing": JSON.stringify(timing),
          },
        },
      )
    const page = Route.define({ id: "books", actions: ({ action }) => ({ rename: action({ ...rename }) }) })
    const events: Array<RouterEvent> = []
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/books", route: page }]) })
      yield* router.firstScreen
      const data = new FormData()
      data.set("intent", "rename")
      data.set("title", "Comets")
      yield* router.submit("/books", data)
    }).pipe(
      Effect.provideService(FormAction.Fetch, fetch),
      Effect.provideService(Journal.RouterJournal, {
        enabled: true,
        actionTimings: true,
        record: (event) => void events.push(event),
      }),
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://forms.test/books"))),
    )
    const runs = events.filter((event) => event._tag === "ActionRun")
    expect(runs.find((event) => event.status === "pending")).not.toHaveProperty("server")
    expect(runs.find((event) => event.status === "done")).toMatchObject({ server: timing })
  }),
)

it.effect("tells the journal what the server measured of a run it refused", () =>
  Effect.gen(function* () {
    const timing = { totalMs: 2, phases: [{ phase: "validation", startMs: 0, durationMs: 1 }] }
    const fetch = async () =>
      Response.json(
        { _tag: "Failure", error: "Taken" },
        {
          status: 422,
          headers: {
            "content-type": "application/vnd.adeptus.action+json",
            "x-adeptus-action-timing": JSON.stringify(timing),
          },
        },
      )
    const page = Route.define({ id: "books", actions: ({ action }) => ({ rename: action({ ...rename }) }) })
    const events: Array<RouterEvent> = []
    yield* Effect.gen(function* () {
      const router = yield* Router.make({ routes: Route.tree([{ path: "/books", route: page }]) })
      yield* router.firstScreen
      const data = new FormData()
      data.set("intent", "rename")
      data.set("title", "Comets")
      yield* Effect.flip(router.submit("/books", data))
    }).pipe(
      Effect.provideService(FormAction.Fetch, fetch),
      Effect.provideService(Journal.RouterJournal, {
        enabled: true,
        actionTimings: true,
        record: (event) => void events.push(event),
      }),
      Effect.scoped,
      Effect.provide(Layer.mergeAll(layerMemory, headless, Navigation.layerMemory("https://forms.test/books"))),
    )
    const runs = events.filter((event) => event._tag === "ActionRun")
    expect(runs.find((event) => event.status === "error")).toMatchObject({ server: timing })
  }),
)

it.effect("keeps the cause of a request that did not come back", () =>
  Effect.gen(function* () {
    const offline = new TypeError("Failed to fetch")
    const failed = yield* Effect.flip(
      submit.pipe(Effect.provideService(FormAction.Fetch, () => Promise.reject(offline))),
    )
    expect(failed).toBeInstanceOf(FormRequestError)
    expect(failed).toMatchObject({ status: 0, cause: offline })
    const html = () =>
      Promise.resolve(new Response("<h1>Bad gateway</h1>", { status: 502, headers: { "content-type": "text/html" } }))
    const refused = yield* Effect.flip(submit.pipe(Effect.provideService(FormAction.Fetch, html)))
    expect(refused).toMatchObject({ status: 502, cause: expect.stringContaining("HTTP 502") })
  }),
)
