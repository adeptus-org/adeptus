// The router's steps run in spans the app's tracer sees whether or not a journal
// records them: production tracing does not depend on DevTools.
import { Effect, Schema, Tracer } from "effect"
import { expect, it } from "@effect/vitest"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: ({ params }) => Effect.succeed("Notes for " + params.name),
  view: (page, { el }) => el("h1", {}, page.data),
})
const app = App.define({ pages: [home, trail] })

const recorded = () => {
  const names: Array<string> = []
  const tracer = Tracer.make({
    span(options) {
      names.push(options.name)
      return Tracer.nativeTracer.span(options)
    },
  })
  return { names, tracer }
}

it.effect("traces the router's steps with no journal", () =>
  Effect.gen(function* () {
    const { names, tracer } = recorded()
    yield* Effect.gen(function* () {
      const router = yield* Testing.router(app)
      yield* router.navigate(app.href(trail, { name: "Calima" }))
    }).pipe(Effect.scoped, Effect.withTracer(tracer))
    const phases = names.filter((name) => /^Router\.[a-z]+(-[a-z]+)+$/.test(name))
    expect(phases).toEqual(expect.arrayContaining(["Router.screen-publish"]))
  }),
)

it.effect("leaves them out when the app turns tracing off", () =>
  Effect.gen(function* () {
    const { names, tracer } = recorded()
    yield* Effect.gen(function* () {
      const router = yield* Testing.router(app)
      yield* router.navigate(app.href(trail, { name: "Calima" }))
    }).pipe(Effect.scoped, Effect.withTracer(tracer), Effect.withTracerEnabled(false))
    expect(names.filter((name) => name.startsWith("Router."))).toEqual([])
  }),
)
