import { Context, Effect, Layer } from "effect"
import type { Scope } from "effect"
import type { InvalidRoutes } from "../core/errors"
import * as Renderer from "../core/Renderer"
import type { AnyRoute } from "../core/route/Route"
import * as Session from "../core/Session"
import * as Store from "../core/store/Store"
import type { Definition } from "../dom/Definition"
import { layerMemory } from "../navigation/Memory"

/** The origin a test's paths are read at, on the client and on the server. */
export const origin = "https://app.test"

/** A path read at the test origin; a whole address as it is. */
export const addressOf = (url: string | URL): URL => new URL(url, origin + "/")

/** What a router in a test stands on: its history in memory at `url`, a store that
 * keeps nothing, nobody signed in and nothing drawing the screens. */
const ground = (url: string) => Layer.mergeAll(layerMemory(url), Store.none, Session.anonymous, Renderer.headless)

/** The services `Testing.router` provides itself: the history, the store, the session
 * and the renderer.
 *
 * @since 0.2.0
 * @category Testing
 */
export type RouterGround = Layer.Success<ReturnType<typeof ground>>

/** The services a test gives, or none: then `ROut`, `E` and `RIn` are inferred as `never`. */
export function servicesOf<ROut, E, RIn>(options: {
  readonly services?: Layer.Layer<ROut, E, RIn>
}): Layer.Layer<ROut, E, RIn>
export function servicesOf(options: { readonly services?: Layer.Layer<unknown, unknown, unknown> }) {
  return options.services ?? Layer.empty
}

/** What `Testing.router` takes besides the app.
 *
 * @since 0.2.0
 * @category Testing
 */
export interface RouterOptions<ROut = never, E = never, RIn = never> {
  /** Where the history starts: a path, read at `https://app.test`, or a whole
   * address. `/` by default. */
  readonly url?: string
  /** The app's services, built with the router and released with the test's scope:
   * what its routes read (a repository in memory, a fixed clock of its own). What it
   * provides of the router's own ground (`Store.ports(Cache.memory)` for a store that
   * keeps what it reads, a `SessionIdentity`) replaces it. */
  readonly services?: Layer.Layer<ROut, E, RIn>
}

/**
 * The router of an app, over a history in memory, for a test: it navigates, reads
 * data and decides screens as on the web, with no document and nothing drawing them.
 * The app's services come from `services`; any it reads that they do not give are
 * asked of the test. Returns once the first screen, at `url`, is decided. The router
 * is closed with the test's scope.
 *
 * Time is Effect's `Clock`: under `TestClock` a slow loader waits until the test moves
 * the clock. Fork a navigation, `TestClock.adjust`, and read `router.state` in between.
 * To watch the first screen load as well, fork `Testing.router` itself.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { App, Page } from "@adeptus/core/web"
 * import { Testing } from "@adeptus/core/testing"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Trails") })
 * const trail = Page.define({
 *   path: "/trails/:name",
 *   params: { name: Schema.String },
 *   load: ({ params }) => Effect.succeed("Notes for " + params.name),
 *   view: (page, { el }) => el("h1", {}, page.data),
 * })
 * const app = App.define({ pages: [home, trail] })
 *
 * export const opened = Effect.gen(function* () {
 *   const router = yield* Testing.router(app)
 *   yield* router.navigate(app.href(trail, { name: "Calima" }))
 *   return (yield* router.state).screen
 * }).pipe(Effect.scoped)
 * ```
 *
 * @since 0.2.0
 * @category Testing
 */
export const router = <
  Routes extends AnyRoute,
  Services,
  Reads,
  PR,
  Layouts extends AnyRoute,
  Self,
  ROut = never,
  E = never,
  RIn = never,
>(
  app: Definition<Routes, Services, Reads, PR, Layouts, Self>,
  options: RouterOptions<ROut, E, RIn> = {},
): Effect.Effect<
  Context.Service.Shape<Definition<Routes, Services, Reads, PR, Layouts, Self>["router"]>,
  InvalidRoutes | E,
  Scope.Scope | Exclude<Services, RouterGround | ROut> | Exclude<RIn, RouterGround>
> =>
  Effect.gen(function* () {
    const base = ground(addressOf(options.url ?? "/").href)
    const given = servicesOf(options).pipe(Layer.provideMerge(base))
    const built = yield* Layer.build(app.router.layer.pipe(Layer.provide(given)))
    // The first screen is the host's to wait for: the app is handed only the navigator.
    yield* Context.get(built, app.router.FirstScreen).firstScreen
    return Context.get(built, app.router)
  })
