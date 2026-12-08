import { Route, Router } from "../../src/router"
import type { TreeEntry, ValidEntries } from "../../src/router"

let made = 0

/** A router service of its own for a test's routes: each call, another id. What an app
 * declares once (`class Shop extends Router.Service<Shop>()("app/Shop", tree) {}`),
 * for a tree a test writes inline. */
export const routerOf = <const Entries extends ReadonlyArray<TreeEntry>>(entries: Entries & ValidEntries<Entries>) => {
  class TestRouter extends Router.Service<TestRouter>()(`test/router/${made++}`, Route.tree<Entries>(entries)) {}
  return TestRouter
}
