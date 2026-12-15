import { Context, Effect } from "effect"
import { Route, Router } from "../../src"
import type { TreeEntry, ValidEntries } from "../../src"

let made = 0

/** A router service of its own for a test's routes: each call, another id. What an app
 * declares once (`class Shop extends Router.Service<Shop>()("app/Shop", tree) {}`),
 * for a tree a test writes inline. */
export const routerOf = <const Entries extends ReadonlyArray<TreeEntry>>(entries: Entries & ValidEntries<Entries>) => {
  class TestRouter extends Router.Service<TestRouter>()(`test/router/${made++}`, Route.tree<Entries>(entries)) {}
  return TestRouter
}

/** A router's keys: its class (its `Navigator`) and the two faces it carries. */
type Keys = Context.Service.Any & {
  readonly Drawing: Context.Service.Any
  readonly FirstScreen: Context.Service.Any
}

/** The three faces of a router, as one: what a test that drives it, reads what it drew
 * and waits on its first screen uses, each face read from its own key. */
export type WholeRouter<K extends Keys> = Context.Service.Shape<K> &
  Context.Service.Shape<K["Drawing"]> &
  Context.Service.Shape<K["FirstScreen"]>

/** A router's three faces in a built graph, each read from its own key. */
export const routerIn = <K extends Keys, I>(context: Context.Context<I>, key: K): WholeRouter<K> => ({
  ...Context.getUnsafe(context, key.FirstScreen),
  ...Context.getUnsafe(context, key.Drawing),
  ...Context.getUnsafe(context, key),
})

/** What a graph that holds a router's three faces holds. */
type Faces<K extends Keys> =
  | Context.Service.Identifier<K>
  | Context.Service.Identifier<K["Drawing"]>
  | Context.Service.Identifier<K["FirstScreen"]>

/** A router's three faces, asked of the graph. */
export const wholeRouter = <K extends Keys>(key: K): Effect.Effect<WholeRouter<K>, never, Faces<K>> =>
  Effect.map(Effect.context<Faces<K>>(), (context) => routerIn(context, key))
