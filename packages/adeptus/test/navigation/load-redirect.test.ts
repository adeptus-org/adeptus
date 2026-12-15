// A load of its own may lead elsewhere once it has read what decides it
// (`Route.redirect`): the router follows it as it does a guard's, and draws no error.
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Query, Route, Router } from "../../src"
import type { AnyRoute, ErrorOf, RouterService } from "../../src"
import * as Navigation from "../../src/navigation"
import { layerMemory } from "../support/defaults"
import { headless } from "../support/headless"

const Item = Schema.Struct({ slug: Schema.String, movedTo: Schema.optional(Schema.String) })

/** An app whose items may have moved: only the item says where to. */
const app = (commit: "when-ready" | "immediate" = "when-ready") => {
  const reads: Array<string> = []
  const items: Record<string, typeof Item.Type> = {
    old: { slug: "old", movedTo: "new" },
    new: { slug: "new" },
    // Two that send to each other: no way out.
    ping: { slug: "ping", movedTo: "pong" },
    pong: { slug: "pong", movedTo: "ping" },
  }
  const ItemBySlug = Query.define("test/load-redirect/item", {
    args: { slug: Schema.String },
    success: Item,
    staleTime: "1 hour",
    fetch: ({ slug }) =>
      Effect.sync(() => {
        reads.push(slug)
        return items[slug] ?? { slug }
      }),
  })
  const item = Route.define({
    id: "item",
    params: Schema.Struct({ slug: Schema.String }),
    commit,
    load: ({ params }) =>
      Effect.gen(function* () {
        const found = yield* ItemBySlug.get(params)
        // Read once: it decides, and it is the route's data.
        if (found.movedTo !== undefined) return yield* Route.redirect(`/items/${found.movedTo}`)
        return found
      }),
  })
  const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
  return {
    reads,
    item,
    home,
    routes: Route.tree([
      { path: "/", route: home },
      { path: "/items/:slug", route: item },
    ]),
  }
}

const run = <A>(
  href: string,
  made: ReturnType<typeof app>,
  body: (
    router: RouterService<AnyRoute>,
    memory: Effect.Success<ReturnType<typeof Navigation.makeMemory>>,
  ) => Effect.Effect<A, unknown>,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const memory = yield* Navigation.makeMemory(`https://app.test${href}`)
      const router = yield* Router.make({ routes: made.routes }).pipe(
        Effect.provide(Layer.succeed(Navigation.Navigation, memory.backend)),
      )
      return yield* body(router, memory)
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(layerMemory, headless))),
  )

/** Until no navigation is under way and a screen is drawn. */
const settled = (router: RouterService<AnyRoute>) =>
  Effect.promise(() =>
    expect.poll(() => router.snapshot().pending === null && router.snapshot().screen._tag !== "Loading").toBe(true),
  )

describe("a load that redirects", () => {
  it("on a click, ends at its target with no entry of the address that moved, told once, after one read", () => {
    const made = app()
    return run("/", made, (router, memory) =>
      Effect.gen(function* () {
        yield* settled(router)
        const result = yield* router.navigate("/items/old")
        expect(result).toEqual({ _tag: "Committed", href: "/items/new" })
        expect(memory.entries()).toEqual(["/", "/items/new"])
        const screen = router.snapshot().screen
        expect(screen).toMatchObject({ _tag: "Ready", routeId: "item", data: { slug: "new" } })
        // The item that moved was read once: by the load that decided.
        expect(made.reads).toEqual(["old", "new"])
        // Nothing failed at the origin, and no error was drawn.
        expect(router.snapshot().linkFailure).toBeNull()
      }),
    )
  })

  it("on the first screen, the address that moved is replaced by its target's", () => {
    const made = app()
    return run("/items/old", made, (router, memory) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/items/new"))
        expect(memory.entries()).toEqual(["/items/new"])
        expect(router.redirected()).toEqual({ href: "/items/new", status: 302 })
      }),
    )
  })

  it("on Back to it, its target takes its entry", () => {
    const made = app()
    return run("/", made, (router, memory) =>
      Effect.gen(function* () {
        // An entry of the address that moved, as a link of another document would leave.
        yield* settled(router)
        yield* router.navigate("/items/new")
        yield* memory.backend.navigate(
          "https://app.test/items/old",
          Navigation.navigateOptions("replace", Navigation.RouterInfo.make({})),
        )
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen.href).toBe("/items/new"))
        expect(memory.entries()).toEqual(["/", "/items/new"])
      }),
    )
  })

  it("with an immediate commit, the URL that moved at once is replaced by its target's", () => {
    const made = app("immediate")
    return run("/", made, (router, memory) =>
      Effect.gen(function* () {
        yield* settled(router)
        yield* router.navigate("/items/old")
        yield* Effect.promise(() =>
          expect.poll(() => router.snapshot().screen).toMatchObject({ _tag: "Ready", href: "/items/new" }),
        )
        expect(memory.entries()).toEqual(["/", "/items/new"])
      }),
    )
  })

  it("redirects that go round are a failure of the route, never a loop", () => {
    const made = app()
    return run("/", made, (router) =>
      Effect.gen(function* () {
        yield* settled(router)
        yield* Effect.exit(router.navigate("/items/ping"))
        yield* Effect.promise(() => expect.poll(() => router.snapshot().screen._tag).toBe("Failed"))
        const screen = router.snapshot().screen
        if (screen._tag !== "Failed") throw new Error("expected a failed screen")
        expect(screen.error._tag).toBe("LoadDefect")
        // Followed a few times, then stopped.
        expect(made.reads.length).toBeLessThan(12)
      }),
    )
  })
})

// Its views are never told of a redirect: it is no error of the route's.
const typed = app().item
export const redirectIsNoError: [Extract<ErrorOf<typeof typed>, { readonly _tag: "Redirect" }>] extends [never]
  ? true
  : false = true
// What else its load can fail with still is.
export const otherErrorsStay: [Extract<ErrorOf<typeof typed>, { readonly _tag: "InvalidQueryArgs" }>] extends [never]
  ? false
  : true = true
