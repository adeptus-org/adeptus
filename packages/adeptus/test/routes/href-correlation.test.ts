import { Effect, Result, Schema } from "effect"
import { expect, it } from "vitest"
import { Route, Router } from "../../src"
import type { AnyRoute, HrefInput } from "../../src"
import { WebRouter } from "../../src/web"
import type { ViewTools } from "../../src/web"

const project = Route.define({
  id: "project",
  params: Schema.Struct({ projectId: Schema.String }),
  search: Schema.Struct({ page: Schema.optional(Schema.FiniteFromString) }),
  load: () => Effect.void,
})
const user = Route.define({
  id: "user",
  params: Schema.Struct({ userId: Schema.FiniteFromString }),
  search: Schema.Struct({ tab: Schema.String }),
  load: () => Effect.void,
})
const home = Route.define({ id: "home", load: () => Effect.void })
const tree = Route.tree([
  { path: "/projects/:projectId", route: project },
  { path: "/users/:userId", route: user },
  { path: "/", route: home },
])
class App extends Router.Service<App>()("href-correlation/App", tree) {}
const page = { views: { ready: () => document.createTextNode("") } }
const app = WebRouter.define({ router: App, pages: { project: page, user: page, home: page } })

type Destination = typeof project | typeof user | typeof home
const addressOf = <R extends Destination>(input: HrefInput<R>) => tree.href<R>(...input)
const destinations: ReadonlyArray<readonly [HrefInput<Destination>, string]> = [
  [[project, { projectId: "a b" }], "/projects/a%20b"],
  [[project, { projectId: "a b" }, { search: { page: 2 } }], "/projects/a%20b?page=2"],
  [[user, { userId: 3 }, { search: { tab: "posts" } }], "/users/3?tab=posts"],
  [[home], "/"],
]

it("forwards a union of complete link arguments to the selected route's codecs", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      for (const [input, href] of destinations) {
        expect(tree.href(...input)).toBe(href)
        expect(addressOf<Destination>(input)).toBe(href)
        expect(app.hrefResult(...input)).toEqual(Result.succeed(href))
        expect(yield* app.link(...input)).toBe(href)
      }
    }),
  ))

/** Checked by tsc. A route selected at runtime has to travel with its arguments. */
export function checkHrefCorrelation(
  route: typeof project | typeof user,
  maybeHome: typeof project | typeof home,
  tools: ViewTools,
  input: HrefInput<Destination>,
  erased: AnyRoute,
) {
  app.href(...input)
  tools.href(...input)
  Route.redirect(...input)
  // @ts-expect-error Both routes require parameters, even though they have no common parameter name.
  tree.href(route)
  // @ts-expect-error These parameters are valid only when project is selected.
  tree.hrefResult(route, { projectId: "abc" })
  // @ts-expect-error Only user accepts this combination.
  tree.link(route, { userId: 3 }, { search: { tab: "posts" } })
  // @ts-expect-error Only home accepts no arguments.
  app.href(maybeHome)
  // @ts-expect-error Required search options belong to user.
  app.hrefResult(user, { userId: 3 })
  // @ts-expect-error The optional query on project takes a decoded number.
  app.link(project, { projectId: "abc" }, { search: { page: "2" } })
  // @ts-expect-error Feature-local link builders follow the same contract.
  tools.href(route, { projectId: "abc" })
  // @ts-expect-error A guard cannot redirect to an unresolved route without its arguments.
  Route.redirect(route)
  // @ts-expect-error Only a descriptor with a known parameter contract can form a link.
  tools.href(erased, {})
  // @ts-expect-error An explicit AnyRoute would discard the required search and params.
  tools.href<AnyRoute>(user, {})
  // @ts-expect-error The tree only accepts the descriptors it registered.
  tree.href<AnyRoute>(user, {})
  // @ts-expect-error The descriptor cannot be swapped independently of its arguments.
  input[0] = home
  // @ts-expect-error A concrete route contextualizes its parameter object and catches typos.
  tree.href(project, { projectId: "abc", projectID: "typo" })
  if (route.id === project.id) tools.href(route, { projectId: "abc" })
  else Route.redirect(route, { userId: 3 }, { search: { tab: "posts" } })
}

it("accepts un-narrowed destinations when their arguments are valid for every route", () => {
  const about = Route.define({ id: "about", load: () => Effect.void })
  const edit = Route.define({
    id: "edit",
    params: project.params,
    search: project.search,
    load: () => Effect.void,
  })
  const links = Route.tree([
    { path: "/", route: home },
    { path: "/about", route: about },
    { path: "/view/:projectId", route: project },
    { path: "/edit/:projectId", route: edit },
    { path: "/users/:userId", route: user },
  ])

  for (const first of [true, false]) {
    expect(links.href(first ? home : about)).toBe(first ? "/" : "/about")
    expect(links.href(first ? project : edit, { projectId: "p" }, { search: { page: 1 } })).toBe(
      first ? "/view/p?page=1" : "/edit/p?page=1",
    )
    const destination = first
      ? ([project, { projectId: "p" }] as const)
      : ([user, { userId: 7 }, { search: { tab: "notes" } }] as const)
    expect(links.href(...destination)).toBe(first ? "/view/p" : "/users/7?tab=notes")
  }
})
