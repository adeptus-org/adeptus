// @vitest-environment happy-dom
import { Effect, Exit, Layer } from "effect"
import { expect, it } from "@effect/vitest"
import { Route } from "../../src"
import type { RoutesOf, TreeEntry } from "../../src"
import * as Navigation from "../../src/navigation"
import { InvalidPages, RootNotFound, WebRouter } from "../../src/web"
import type { PagesOf } from "../../src/web"
import { routerOf } from "../support/router"
import * as Caches from "../../src/cache"
import { headless } from "../support/headless"

const text = (value: string) => () => document.createTextNode(value)
const child = Route.define({ id: "child", load: () => Effect.succeed("child") })
const grandchild = Route.define({ id: "grandchild", load: () => Effect.succeed("grandchild") })
const inner = Route.define({ id: "inner", load: () => Effect.succeed("inner") })
const outer = Route.define({ id: "outer", load: () => Effect.succeed("outer") })
const home = Route.define({ id: "home", load: () => Effect.succeed("home") })
const routes = [
  { path: "/", route: home },
  {
    path: "/a",
    layout: outer,
    children: [
      { path: "b", route: child },
      { path: "c", layout: inner, children: [{ path: "d", route: grandchild }] },
    ],
  },
] satisfies ReadonlyArray<TreeEntry>
// The same id as `grandchild`, another route.
const impostor = Route.define({ id: "grandchild", load: () => Effect.succeed("other") })

const all = {
  home: { views: { ready: text("home") } },
  outer: { views: { ready: text("outer") } },
  child: { views: { ready: text("child") } },
  inner: { views: { ready: text("inner") } },
  grandchild: { views: { ready: text("grandchild") } },
}

/** A malformed JavaScript page table handed to a tree with known services. */
const build = (
  pages: Readonly<Record<string, unknown>>,
  root: string | HTMLElement = document.createElement("main"),
  tree: ReadonlyArray<(typeof routes)[number] | { path: string; route: typeof impostor }> = routes,
) =>
  Effect.provide(
    Effect.exit(
      Effect.scoped(
        Layer.build(
          WebRouter.layer(
            WebRouter.define({ router: routerOf(tree), pages: pages as PagesOf<RoutesOf<typeof tree>> }),
            { root },
          ).pipe(
            Layer.provide(
              WebRouter.platform({ cache: Caches.memory, navigation: Navigation.layerMemory("https://app.test/") }),
            ),
          ),
        ),
      ),
    ),
    headless,
  )

const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined

it.effect("builds with one page for each route of the tree", () =>
  Effect.gen(function* () {
    expect(Exit.isSuccess(yield* build(all))).toBe(true)
  }),
)

it.effect("fails, typed, with a page missing or under an id no route has", () =>
  Effect.gen(function* () {
    const { grandchild: _left, ...missing } = all
    expect(failure(yield* build(missing))).toMatchObject({
      _tag: "InvalidPages",
      missing: ["grandchild"],
      extra: [],
      shared: [],
    })

    const extra = failure(yield* build({ ...all, stray: { views: { ready: text("stray") } } }))
    expect(extra).toBeInstanceOf(InvalidPages)
    expect(extra).toMatchObject({ missing: [], extra: ["stray"], shared: [] })
    expect((extra as InvalidPages).message).toContain("stray")
  }),
)

it.effect("fails, typed, when two routes of the tree share an id: a page names one route only", () =>
  Effect.gen(function* () {
    const shared = failure(
      yield* build(all, document.createElement("main"), [...routes, { path: "/x", route: impostor }]),
    )
    expect(shared).toMatchObject({ _tag: "InvalidPages", missing: [], extra: [], shared: ["grandchild"] })
  }),
)

it.effect("fails, typed, when the root is not in the document", () =>
  Effect.gen(function* () {
    const exit = yield* build(all, "#nowhere")
    expect(failure(exit)).toBeInstanceOf(RootNotFound)
  }),
)
