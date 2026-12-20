# Routes apart from their views

`Route.define` declares a route's params, search, data, guard, services and actions without a view. `Route.tree` gives each route its path. A `Router.Service` class names the router, and `WebRouter.define` attaches a view to each route ID. Use this style when the routes module must not import templates: tests that only navigate, a server or another renderer, or one tree shared by several apps.

```ts
import { Boolean as Bool, Effect, Schema } from "effect"
import { Query, Route, Router } from "@adeptus/core"
import { Motion, Page, WebRouter } from "@adeptus/core/web"

class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.String }) {
  get message() {
    return "No project " + this.id
  }
}
const Project = Query.define("app/Project", {
  args: { id: Schema.String },
  success: Schema.String,
  error: Missing,
  fetch: ({ id }) =>
    Bool.match(id === "0", {
      onTrue: () => Effect.fail(new Missing({ id })),
      onFalse: () => Effect.succeed("Project " + id),
    }),
})
export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  query: ({ params }) => Route.query(Project, params),
  onLoadError: "destination",
})
export const tree = Route.tree([{ path: "/projects/:id", route: project }])
export class AppRouter extends Router.Service<AppRouter>()("app/Router", tree) {}

export const app = WebRouter.define({
  router: AppRouter,
  pages: {
    project: {
      views: { ready: Page.template(project, (page, ui) => ui.el("h1", {}, page.data)) },
      enter: Motion.fadeIn({ duration: 200 }),
    },
  },
})
```

- Page keys are route IDs. Without an explicit `id`, `Route.tree` derives one from the full path pattern, such as `/projects/:id` or `layout:/projects/:id` for a layout.
- Callbacks such as `onLoadError` and `actions` infer their types fully here, so no annotation is needed.
- `tree.href(project, { id })` builds links. `Route.redirect(tree.href(...))` redirects from a `guard` (a 302 on the server); `Route.redirectWith(308)(...)` answers with another status.
- `Testing.router(app)` from `@adeptus/core/testing` runs the app's router in tests over a history in memory. `AppRouter.layer` is the router on its own, for a host that provides the history, store, session and renderer itself.
