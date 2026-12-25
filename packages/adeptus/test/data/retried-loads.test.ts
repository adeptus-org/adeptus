// Opening a page again is how a person retries a load that hangs: past a while, the new
// navigation loads again what only navigations wait for, instead of joining it.
import { Effect, Fiber, Layer, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "@effect/vitest"
import { Query, Route } from "../../src"
import { Store } from "../../src/advanced"
import * as Cache from "../../src/cache"
import { RETRIED_LOAD_AGE } from "../../src/core/loads/Producers"
import { Testing } from "../../src/testing"
import { App, Page } from "../../src/web"

const view = (_: unknown, ui: Page.TemplateUI) => ui.el("p", {})

/** An app at `/`, with a page whose first read hangs, and a composed one over that read. */
const setup = Effect.gen(function* () {
  const seen = { reads: 0, stopped: 0 }
  const item = Query.define("retried/item", {
    success: Schema.Number,
    staleTime: "1 hour",
    fetch: () =>
      Effect.suspend(() => (++seen.reads === 1 ? Effect.never : Effect.succeed(seen.reads))).pipe(
        Effect.onInterrupt(() => Effect.sync(() => seen.stopped++)),
      ),
  })
  const composed = Query.define("retried/composed", {
    success: Schema.Number,
    staleTime: "1 hour",
    // Its input begins later than it does.
    fetch: () => Effect.andThen(Effect.sleep("4 seconds"), Effect.orDie(item.get({}))),
  })
  const pages = [
    Page.define({ path: "/", view }),
    Page.define({ path: "/other", view }),
    Page.define({ path: "/item", query: () => Route.query(item, {}), view }),
    Page.define({ path: "/now", commit: "immediate", query: () => Route.query(item, {}), view }),
    Page.define({ path: "/composed", query: () => Route.query(composed, {}), view }),
  ] as const
  const services = Layer.succeedContext(yield* Layer.build(Store.ports(Cache.memory)))
  const starting = yield* Effect.forkChild(Testing.router(App.define({ pages }), { services }))
  yield* TestClock.adjust("1 millis")
  const router = yield* Fiber.join(starting)
  /** Follows a link, as a person who does not wait for it, and lets what can settle do so. */
  const click = Effect.fnUntraced(function* (href: string) {
    yield* Effect.forkScoped(Effect.exit(router.navigate(href)))
    yield* Effect.replicateEffect(TestClock.adjust("1 millis"), 2)
  })
  const shown = Effect.map(router.state, ({ screen }) =>
    screen._tag === "Ready" ? { href: screen.href, data: screen.data } : { href: screen.href, data: screen._tag },
  )
  return { seen, item, services, router, click, shown }
})

it.effect.each(["/item", "/now"])("%s: a second click loads again what hangs", (href) =>
  Effect.gen(function* () {
    const { seen, click, shown } = yield* setup
    yield* click(href)
    yield* TestClock.adjust(RETRIED_LOAD_AGE)
    yield* click(href)
    expect(yield* shown).toEqual({ href, data: 2 })
    expect(seen).toEqual({ reads: 2, stopped: 1 })
  }),
)

it.effect("a click soon after the first joins its load, and a later one does not", () =>
  Effect.gen(function* () {
    const { seen, click, shown } = yield* setup
    yield* click("/item")
    yield* TestClock.adjust(RETRIED_LOAD_AGE - 10)
    yield* click("/other")
    yield* click("/item")
    expect(seen).toEqual({ reads: 1, stopped: 0 })
    yield* TestClock.adjust("1 second")
    yield* click("/item")
    expect(yield* shown).toEqual({ href: "/item", data: 2 })
  }),
)

it.effect("a composed query loads again with the input it waited for, however young", () =>
  Effect.gen(function* () {
    const { seen, click, shown } = yield* setup
    yield* click("/composed")
    yield* TestClock.adjust(RETRIED_LOAD_AGE)
    expect(seen.reads).toBe(1)
    yield* click("/composed")
    yield* TestClock.adjust("4 seconds")
    expect(yield* shown).toEqual({ href: "/composed", data: 2 })
    expect(seen).toEqual({ reads: 2, stopped: 1 })
  }),
)

it.effect("a preload that waits for the load restarts nothing, nor keeps the click from it", () =>
  Effect.gen(function* () {
    const { seen, router, click, shown } = yield* setup
    yield* click("/item")
    yield* TestClock.adjust(RETRIED_LOAD_AGE)
    yield* Effect.forkScoped(router.preload("/item"))
    yield* TestClock.adjust("1 second")
    expect(seen.reads).toBe(1)
    yield* click("/item")
    expect(yield* shown).toEqual({ href: "/item", data: 2 })
  }),
)

it.effect("a load that something else waits for too goes on", () =>
  Effect.gen(function* () {
    const { seen, item, services, click } = yield* setup
    yield* Effect.forkScoped(item.get({}).pipe(Effect.provide(services)))
    yield* click("/item")
    yield* TestClock.adjust(RETRIED_LOAD_AGE)
    yield* click("/item")
    expect(seen).toEqual({ reads: 1, stopped: 0 })
  }),
)
