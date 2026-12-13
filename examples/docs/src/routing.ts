import type { Article } from "./article-model"

export const routing: ReadonlyArray<Article> = [
  {
    slug: "routes",
    title: "Route definitions",
    summary: "Build a project page and an editor that share a layout. Give every tab a URL you can bookmark.",
    group: "Routing",
    sections: [
      {
        id: "decode-the-url",
        title: "Decode path and search parameters",
        body: "Use a copy of the [Quick start](/docs/quick-start) app. This guide and the next five turn it into a project editor.\n\nAt `/projects/atlas?tab=notes`, the path selects Atlas and the search field selects a tab. The schema gives TypeScript the two possible tab names and checks them when someone follows a link. Omit `tab` to open the overview.",
        file: "src/project.ts",
        code: `import { Effect, Schema } from "effect"
import { Route } from "@adeptus/core"

export const params = Schema.Struct({ id: Schema.String })
export const search = Schema.Struct({
  tab: Schema.optional(Schema.Literals(["overview", "notes"])),
})

export const project = Route.define({
  id: "project",
  params,
  search,
  load: ({ params }) => Effect.succeed({ title: params.id }),
})`,
      },
      {
        id: "guard-a-route",
        title: "Redirect before loading",
        body: "Send visitors to Atlas before the branch loads. The redirect uses the path assigned to `project` in the next step and returns HTTP 302 on the server. Use `guard` to validate an address or redirect. It receives the decoded `params`, `search` and the full `url`. A guard can read services from the app and parent layouts. The router checks access before it builds this route’s `provides` layer, even when the next navigation can reuse an existing instance.",
        file: "src/routes.ts",
        code: `import { Route } from "@adeptus/core"
import { params, project } from "./project"

export const home = Route.define({
  id: "home",
  guard: () => Route.redirect(project, { id: "atlas" }),
})

export const shell = Route.define({ id: "shell", params })
export const edit = Route.define({ id: "edit", params })`,
      },
      {
        id: "nest-pages",
        title: "Map the layout and its children",
        body: "Append this tree to the same file. The layout wraps the index page at `/projects/:id` and its editor at `/projects/:id/edit`. Child paths are relative. Declare inherited path parameters on each route. TypeScript checks their names against the full path. Use a distinct route ID for every page and layout.",
        file: "src/routes.ts · append",
        code: `export const tree = Route.tree([
  { path: "/", route: home },
  {
    path: "/projects/:id",
    layout: shell,
    index: project,
    children: [{ path: "edit", route: edit }],
  },
])`,
      },
      {
        id: "build-a-link",
        title: "Build and check a URL",
        body: "Use `tree.href` for known values. For user input that may fail encoding, use `tree.hrefResult` to inspect the result or `tree.link` in an Effect. The reverse operation, `tree.match`, checks a URL without running guards or loaders. Try `?tab=typo` for `Invalid`, or `/other` for `NotFound`.\n\nTo run this check, add `import './links'` to the browser entry and inspect the console. Continue to [Navigation](/docs/navigation) to render the pages.",
        file: "src/links.ts · optional check",
        code: `import { Effect } from "effect"
import { project } from "./project"
import { edit, tree } from "./routes"

const notes = tree.href(project, { id: "atlas" }, {
  search: { tab: "notes" },
})
// /projects/atlas?tab=notes
const editor = tree.href(edit, { id: "atlas" })
// /projects/atlas/edit

const match = await Effect.runPromise(
  tree.match(new URL(notes, "https://example.org")),
)
console.log(editor, match._tag) // /projects/atlas/edit Matched`,
      },
    ],
  },
  {
    slug: "navigation",
    title: "Navigation",
    summary:
      "Connect the routes to views, keep the project navigation in place and decide when the address bar changes.",
    group: "Routing",
    sections: [
      {
        id: "follow-a-link",
        title: "Navigate between child pages",
        body: "Continue with the tree from [Route definitions](/docs/routes). Build ordinary anchors with `page.href` so visitors can copy a URL or open it in another tab. Mark one child element with `data-router-outlet`. Adeptus draws the overview or editor there and can keep the layout mounted when the project ID stays the same.",
        file: "src/layout.ts",
        code: `import { Page } from "@adeptus/core/web"
import { project } from "./project"
import { edit, shell } from "./routes"

export const layout = Page.template(shell, (page, { el }) => {
  const { id } = page.params
  return el("section", {},
    el("nav", { "aria-label": "Project" },
      el("a", { href: page.href(project, { id }) }, "Overview"),
      " · ",
      el("a", {
        href: page.href(project, { id }, { search: { tab: "notes" } }),
        "data-router-link": "notes",
      }, "Notes"),
      " · ",
      el("a", { href: page.href(edit, { id }) }, "Edit"),
    ),
    el("div", { "data-router-outlet": "" }),
  )
})`,
      },
      {
        id: "read-the-tab",
        subsection: true,
        title: "Render the selected tab",
        body: "Read the decoded search field in the template. Changing the tab changes the URL, so the browser can restore it on Back or a reload. The editor starts with a heading. In [Actions and forms](/docs/actions) you’ll replace it with a working form.",
        file: "src/views.ts",
        code: `import { Page } from "@adeptus/core/web"
import { project } from "./project"
import { edit } from "./routes"

export const detail = Page.template(project, (page, { el }) =>
  el("section", {},
    el("h1", {}, page.data.title),
    el("p", {}, page.search.tab === "notes" ? "Notes" : "Overview"),
  )
)

export const editor = Page.template(edit, (page, { el }) =>
  el("h1", {}, "Edit " + page.params.id)
)`,
      },
      {
        id: "connect-the-pages",
        subsection: true,
        title: "Register the views",
        body: "Replace the starter’s app module. Each key in `pages` corresponds to a route ID, including the layout and the redirect. Keep the starter’s browser entry. Open `/`, follow Notes, then Edit, then go Back. You should be at `/projects/atlas?tab=notes` again.",
        file: "src/app.ts",
        code: `import { Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { home, tree } from "./routes"
import { layout } from "./layout"
import { detail, editor } from "./views"

class Projects extends Router.Service<Projects>()("app/Projects", tree) {}

export const app = WebRouter.define({
  router: Projects,
  pages: {
    home: { views: {
      ready: Page.template(home, (_, { el }) => el("p", {}, "Opening…")),
    } },
    shell: { views: { ready: layout } },
    project: { views: { ready: detail } },
    edit: { views: { ready: editor } },
  },
})`,
      },
      {
        id: "choose-when-to-commit",
        title: "Choose when the address changes",
        body: 'The default `commit: "when-ready"` keeps the current address and view while a link’s destination prepares. For a page with a useful loading view, set `commit: "immediate"` on its route. Opening a URL directly or traversing history can also show a loading view while the data arrives. See [Errors and loading](/docs/errors) for both cases.',
      },
      {
        id: "show-feedback",
        subsection: true,
        title: "Show feedback on the link",
        body: "During a deferred navigation, the source element can receive `data-navigation`. Quick transitions skip the pending mark. A stable `data-router-link` lets a browser ref distinguish two links to the same address when subscribing with `tools.linkState`. Add these styles to a stylesheet loaded by the app.",
        file: "CSS",
        code: `a[data-navigation="pending"] {
  cursor: progress;
  text-decoration-style: dotted;
}

a[data-navigation="failed"] {
  text-decoration: underline wavy;
}`,
      },
      {
        id: "navigate-from-code",
        title: "Navigate from code",
        body: 'Keep the handle returned by `start` when an application command needs to navigate. Use `history: "replace"` for changes that should leave no extra Back step. The promise resolves on commit or handoff to the browser and can reject if a newer navigation supersedes it or a load fails at the origin. Call `running.dispose()` when removing the host.',
        file: "src/entry.client.ts · optional replacement",
        code: `import { start } from "@adeptus/core/web"
import { app } from "./app"
import { project } from "./project"

const running = await start(app, { root: "#view" })
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())

export function openNotes(id: string) {
  const href = app.href(project, { id }, { search: { tab: "notes" } })
  return running.navigate(href, { history: "replace" })
}`,
      },
    ],
  },
  {
    slug: "data-loading",
    title: "Data loading",
    summary: "Load the project first, stream its notes independently and reuse typed reads across routes.",
    group: "Data and forms",
    sections: [
      {
        id: "define-a-query",
        title: "Define a read and its failure",
        body: "Give the project app from [Navigation](/docs/navigation) a small in-memory data source. The query name and encoded arguments identify one read. Reuse the definition anywhere you need that project. `MissingProject` models an expected failure, so a view can tell a missing record from an unexpected error. The map lives in the browser and resets on reload.",
        file: "src/queries.ts",
        code: `import { Effect, Schema } from "effect"
import { Query } from "@adeptus/core"

export const Project = Schema.Struct({ id: Schema.String, title: Schema.String })
export class MissingProject extends Schema.TaggedError<MissingProject>()(
  "MissingProject", { id: Schema.String },
) {}

export const titles = new Map([["atlas", "Atlas"], ["luna", "Luna"]])

export const ProjectById = Query.define("projects/ById", {
  args: { id: Schema.String },
  success: Project,
  error: MissingProject,
  staleTime: "1 minute",
  fetch: ({ id }) => Effect.fromNullishOr(titles.get(id)).pipe(
    Effect.map((title) => ({ id, title })),
    Effect.mapError(() => new MissingProject({ id })),
  ),
})`,
      },
      {
        id: "defer-a-resource",
        subsection: true,
        title: "Give slow data its own query",
        body: "Append a second query. The delay simulates a slow notes service. A named resource lets the title appear while the notes are still loading. Each resource gets its own loading, success and failure states.",
        file: "src/queries.ts · append",
        code: `export const Notes = Query.define("projects/Notes", {
  args: { id: Schema.String },
  success: Schema.Array(Schema.String),
  staleTime: "20 seconds",
  fetch: ({ id }) => Effect.succeed(["First note for " + id]).pipe(
    Effect.delay("1 second"),
  ),
})`,
      },
      {
        id: "load-the-page",
        title: "Select the data for a route",
        body: "In `src/project.ts`, remove `Effect` from the imports and replace the old `project` declaration. Keep the existing params and search schemas. Use `query` to select the entry from `params`, `search` and `url`. Keep side effects in the fetcher. Choose `load` instead when you need a plain Effect with the request signal, cache mode, response callback and form data. This example starts notes for either tab so they may already be ready when a visitor opens Notes.",
        file: "src/project.ts · replace project",
        code: `import { Notes, ProjectById } from "./queries"

export const project = Route.define({
  id: "project",
  params,
  search,
  query: ({ params }) => Route.query(ProjectById, params),
  resources: ({ data }) => ({
    notes: Route.query(Notes, { id: data.id }),
  }),
  onLoadError: "destination",
})`,
      },
      {
        id: "render-the-resource",
        subsection: true,
        title: "Render the resource",
        body: "Replace just the detail view. Open `/projects/atlas?tab=notes` directly and watch the heading appear before the note. The region can also receive server-streamed updates. If a note fails, the project and its editor remain usable.",
        file: "src/views.ts · replace detail",
        code: `export const detail = Page.template(project, (page, ui) =>
  ui.el("section", {},
    ui.el("h1", {}, page.data.title),
    page.search.tab === "notes"
      ? ui.stream(page.resources.notes, {
          loading: () => ui.el("p", { role: "status" }, "Loading notes…"),
          ready: (notes) => ui.el("ul", {},
            ...notes.map((note) => ui.el("li", {}, note))),
          error: () => ui.el("p", { role: "alert" }, "Notes unavailable"),
        })
      : ui.el("p", {}, "Overview"),
  )
)`,
      },
      {
        id: "compose-queries",
        title: "Read one query inside another",
        body: "Use `get` inside a fetcher to wait for fresh data and record a dependency. Here a changed project can invalidate its derived label. The input schema already guarantees a string ID, so an encoding failure would be a programming error. Handle `InvalidQueryArgs` explicitly if the arguments could fail validation.",
        file: "src/queries.ts · optional addition",
        code: `export const ProjectLabel = Query.define("projects/Label", {
  args: { id: Schema.String },
  success: Schema.String,
  error: MissingProject,
  fetch: ({ id }) => ProjectById.get({ id }).pipe(
    Effect.map(({ title }) => title + " (" + id + ")"),
    Effect.catchTag("InvalidQueryArgs", Effect.die),
  ),
})`,
      },
      {
        id: "browser-query-endpoint",
        title: "Move the read to a service",
        body: "For an application with a backend, use `Query.Service` to keep a single contract and supply different implementations. The [HTTP guide](/docs/http) shows how to register a `Query.endpoint` for browser reads and provide the data service directly during server rendering. Keep each result limited to fields the browser may receive.",
      },
    ],
  },
  {
    slug: "cache",
    title: "Caching and invalidation",
    summary: "Choose which reads to reuse, decide how long they stay fresh and refresh just the data a write changes.",
    group: "Data and forms",
    sections: [
      {
        id: "enable-reuse",
        title: "Keep answers in memory",
        body: "In the project app from [Data loading](/docs/data-loading), concurrent readers of the same key share an in-flight load. Later reads fetch again. Add a cache at the mount to keep results across visits. Open Notes, wait for the note, visit Edit and return within 20 seconds. The notes query can now answer immediately.",
        file: "src/entry.client.ts",
        code: `import * as Cache from "@adeptus/core/cache"
import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, {
  root: "#view",
  cache: Cache.memory,
})
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())`,
      },
      {
        id: "set-freshness",
        title: "Choose what to show after expiry",
        body: 'A query’s `staleTime` controls reuse on the next read. It does not start a timer that polls the server. The default `whenStale: "draw"` allows a usable stale value to appear while the router refreshes it. Set `whenStale: "wait"` when showing an old answer would be misleading. Put the policy on the query when a route loads with `Route.query`.',
        file: "src/queries.ts · options inside ProjectById",
        code: `staleTime: "1 minute",
whenStale: "wait",`,
      },
      {
        id: "http-freshness",
        subsection: true,
        title: "Use the response’s cache policy",
        body: 'A query without `staleTime` defaults to HTTP freshness. A custom fetcher should forward the supplied `signal` and `cache` to fetch and call `respond(response)`. With `freshness: "http"`, `max-age=60` and `Age: 20` leave 40 seconds of freshness. Set `staleTime` alongside that mode for a fallback when the response has no timing. A reported `no-store` prevents reuse in cache and history even with a custom duration.',
      },
      {
        id: "invalidate-an-entry",
        title: "Invalidate by argument, query or tag",
        body: "In an Effect with access to the mounted store, yield `ProjectById.invalidate({ id })` to expire one key or `ProjectById.invalidateAll` for all projects. Inside an action, return the affected reads from `invalidates`. Use `Query.tag` for related lists. The router refreshes affected reads on screen and expires the rest for the next visit.",
        file: "src/queries.ts · optional list query",
        code: `export const lists = Query.tag("project-lists")
export const ProjectList = Query.define("projects/List", {
  success: Schema.Array(Project),
  tags: () => [lists],
  fetch: () => Effect.sync(() =>
    Array.from(titles, ([id, title]) => ({ id, title }))
  ),
})

// In an action where lists, ProjectById and Route are in scope:
// invalidates: ({ params }) => [Route.query(ProjectById, params), lists],`,
      },
      {
        id: "choose-storage",
        title: "Choose a lifetime",
        body: "Keep `Cache.memory` for this example. For other browser apps, `Cache.sessionStorage` can survive reloads in a tab and `Cache.localStorage` shares storage across tabs on the origin. `Cache.storage(layer)` accepts an Effect KeyValueStore layer. On the server, passing `cache: Cache.memory` to `ServerRouter.handler` gives each request its own cache.",
      },
      {
        id: "history-and-session",
        subsection: true,
        title: "Restore history for the right session",
        body: "Set `persist: true` on a route to save eligible query data and resources in its history entry. Reload can show the snapshot while refreshing. A link opened in another tab has its own entry. For a signed-in app, use a public, opaque session identifier that matches the server. Updating the identity rotates the store and drops mismatched snapshots. Keep credentials out of the identifier and query arguments.",
        file: "src/entry.client.ts · session-aware variant",
        code: `import { Effect, SubscriptionRef } from "effect"
import { Session } from "@adeptus/core"
import * as Cache from "@adeptus/core/cache"
import { start } from "@adeptus/core/web"
import { app } from "./app"

const identity = await Effect.runPromise(SubscriptionRef.make(""))
const running = await start(app, {
  root: "#view",
  cache: Cache.memory,
  session: Session.fromRef(identity),
})
if (import.meta.hot) import.meta.hot.dispose(() => running.dispose())

export const changeAccount = (id: string) =>
  Effect.runPromise(SubscriptionRef.set(identity, id))`,
      },
    ],
  },
  {
    slug: "actions",
    title: "Actions and forms",
    summary: "Rename a project with a typed form, show the change while saving and recover from a refused write.",
    group: "Data and forms",
    sections: [
      {
        id: "define-an-action",
        title: "Describe the form",
        body: "Continue with the map and queries from [Data loading](/docs/data-loading). Declare the input, result and expected failure once. A blank or whitespace-only title fails validation before the writer runs. The form contract includes a browser transport for server actions. The first version below overrides it so you can try the interaction without a backend. Keep [memory caching](/docs/cache#enable-reuse) enabled to see how the action refreshes the stored project.",
        file: "src/rename.ts",
        code: `import { Schema } from "effect"
import { FormAction } from "@adeptus/core"
import { Project } from "./queries"

export class Refused extends Schema.TaggedError<Refused>()(
  "Refused", { message: Schema.String },
) {}

export const renameForm = FormAction.define({
  input: Schema.Struct({ title: Schema.Trimmed.check(Schema.isNonEmpty()) }),
  success: Project,
  error: Refused,
})`,
      },
      {
        id: "attach-an-action",
        subsection: true,
        title: "Update the editor route",
        body: "Replace `edit` before the tree declaration. The editor now reads the same project as the detail page. While saving, `optimistic` changes the visible title. A failure rolls that change back. Success expires the edited project so readers see the new value. Omitting `invalidates` reloads the whole screen after success.",
        file: "src/routes.ts · replace edit",
        code: `import { Effect } from "effect"
import { ProjectById, titles } from "./queries"
import { Refused, renameForm } from "./rename"

export const edit = Route.define({
  id: "edit",
  params,
  query: ({ params }) => Route.query(ProjectById, params),
  actions: ({ action }) => ({
    rename: action({
      ...renameForm,
      optimistic: ({ data, input }) => ({ ...data, title: input.title }),
      run: ({ params, input }) => Effect.gen(function* () {
        yield* Effect.sleep("600 millis")
        if (input.title === "Reserved") {
          return yield* new Refused({ message: "Choose a different title." })
        }
        titles.set(params.id, input.title)
        return { id: params.id, title: input.title }
      }),
      invalidates: ({ params }) => [Route.query(ProjectById, params)],
    }),
  }),
})`,
      },
      {
        id: "track-the-button",
        title: "Show status for one button",
        body: "Add a browser ref above the editor view. `tools.submitState` tracks the button that submitted this form, even when another button sends the same intent. The router sets `aria-busy` while the request runs. A failed state includes a message and a `retry` callback. Here the user can correct the title and submit again.",
        file: "src/views.ts · before editor",
        code: `import { Effect } from "effect"
import { SubmitStatus } from "@adeptus/core/web"

const track = Page.ref<HTMLFormElement>()((form, tools) =>
  Effect.sync(() => {
    const button = form.querySelector("button")!
    const status = form.querySelector("output")!
    tools.submitState(button, (state) => {
      button.disabled = state._tag === "Pending"
      status.value = SubmitStatus.match(state, {
        Idle: () => "",
        Pending: () => "Saving…",
        Succeeded: () => "Saved",
        Failed: ({ message }) => message,
      })
    })
  })
)`,
      },
      {
        id: "submit-a-form",
        title: "Send a named intent",
        body: "Replace the editor view. The input name matches the schema field. The submit button selects the action by its `intent`. Use a unique intent name along the layout and page branch. Visit `/projects/atlas/edit`, save a new title, then try `Reserved`. Watch the heading change and roll back. The local demo resets when the document reloads.",
        file: "src/views.ts · replace editor",
        code: `export const editor = Page.template(edit, (page, { el }) =>
  el("section", {},
    el("h1", {}, page.data.title),
    el("form", { method: "post", ref: track() },
      el("label", { for: "title" }, "Project title"),
      el("input", {
        id: "title", name: "title", value: page.data.title, required: true,
      }),
      el("button", { type: "submit", name: "intent", value: "rename" },
        "Save title"),
      el("output", { "aria-live": "polite" }),
    ),
  )
)`,
      },
      {
        id: "call-from-code",
        subsection: true,
        title: "Run the same action from code",
        body: "Use the handle returned by `start` to run an intent from a command. Pass the route, intent, target URL and raw form fields. Await the result or catch a rejection in the caller. The editor’s submit button tracks only submissions it initiated.",
        file: "src/entry.client.ts · after start",
        code: `import { edit } from "./routes"

export const renameAtlas = (title: string) =>
  running.act(edit, "rename", app.href(edit, { id: "atlas" }), { title })`,
      },
      {
        id: "bind-native-post",
        title: "Move the write to a server",
        body: "For a [server-rendered app](/docs/server-rendering), replace the browser map with reads from your backend and remove the local `run` override so the contract posts to the editor URL. Bind the same contract on the server. Pass a writer that checks the request and updates the same source used for reads. Export `handleRequest = handleEdits(yourWriter)` beside `render` in your server entry. If you already handle HTTP routes, dispatch only editor POSTs here.",
        file: "src/actions.server.ts",
        code: `import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { app } from "./app"
import type { Project } from "./queries"
import { type Refused, renameForm } from "./rename"
import { edit } from "./routes"

type Write = (request: Request, id: string, title: string) =>
  Effect.Effect<typeof Project.Type, Refused>

export function handleEdits(write: Write) {
  const rename = ServerActions.bind(edit, "rename", renameForm,
    ({ request, params, input }) => write(request, params.id, input.title),
    { fields: ["title"] },
  )
  const dispatch = ServerActions.handler(app.tree, [rename])
  return (request: Request) => {
    if (request.method !== "POST") return undefined
    return Effect.runPromise(dispatch(request), { signal: request.signal })
  }
}`,
      },
      {
        id: "verify-native-post",
        subsection: true,
        title: "Verify both submission paths",
        body: "Try the server-rendered form with JavaScript disabled. A successful native POST redirects with HTTP 303. Invalid input returns an editable 422 response showing only the public fields listed in `fields`. With JavaScript enabled, the contract decodes success or a declared error without adding a history entry. A transport failure can surface as `FormRequestError`. See `examples/playground/src/entry.server.ts` for an implementation with request services.",
      },
    ],
  },
  {
    slug: "errors",
    title: "Errors and loading",
    summary:
      "Show progress where people are waiting. Distinguish a bad link from a missing project or a failed request.",
    group: "Data and forms",
    sections: [
      {
        id: "choose-placement",
        title: "Decide where a failure belongs",
        body: 'During a `when-ready` navigation that has yet to commit, the default `onLoadError: "origin"` keeps the reader at the source. The project route uses `destination` so a missing project has a shareable error page. Once the destination URL has committed, including on direct visits, the error appears there. You can also choose per failure with a function.',
        file: "src/project.ts · alternative route option",
        code: `onLoadError: (error) =>
  error._tag === "MissingProject" ? "destination" : "origin",`,
      },
      {
        id: "fallback-screens",
        title: "Handle loading and unknown paths",
        body: "Add two app-wide screens to the project editor from [Actions and forms](/docs/actions). A loading screen appears when the destination needs data or code and has no usable page yet. An address outside the route tree reaches `notFound` when the app serves that document. An ordinary link outside the tree can trigger a full document request, so configure the host to handle unknown paths too.",
        file: "src/screens.ts",
        code: `import { Page, type ErrorViewProps } from "@adeptus/core/web"
import type { MissingProject } from "./queries"

export const loading = Page.screen((_, { el }) =>
  el("p", { role: "status" }, "Opening project…")
)

export const notFound = Page.screen((_, { el }) =>
  el("section", {},
    el("h1", {}, "Page not found"),
    el("a", { href: "/" }, "Open Atlas"),
  )
)`,
      },
      {
        id: "retry",
        subsection: true,
        title: "Offer a retry when it can help",
        body: "A failed typed read arrives as `LoadFailed`, with the original error in `error.error`. An invalid address fails before loading. Render a link back to a known page in both cases. Use `ui.option` to add a retry button only when the router supplies a callback.",
        file: "src/screens.ts · append",
        code: `export const error = Page.screen<ErrorViewProps<MissingProject>>(
  ({ error, retry }, ui) => {
    const message =
      error._tag === "InvalidSearch" || error._tag === "InvalidRouteParams"
        ? "Check the project address."
        : error._tag === "LoadFailed" && error.error._tag === "MissingProject"
          ? "Project " + error.error.id + " was not found."
          : "Could not open this project."

    return ui.el("section", {},
      ui.el("h1", { role: "alert" }, message),
      ui.el("a", { href: "/" }, "Open Atlas"),
      ui.option(retry, (again) =>
        ui.el("button", { type: "button", on: { click: again } }, "Try again")),
    )
  }
)`,
      },
      {
        id: "register-screens",
        subsection: true,
        title: "Connect the screens to the app",
        body: "Import the screens and replace just the app definition. Keep the existing imports and `Projects` service. A particular page can override `loading` or `error` in its own `views`. A view module that could not load needs the app-wide fallback, since its page code may be unavailable.",
        file: "src/app.ts · replace app",
        code: `import { loading, notFound, error } from "./screens"

export const app = WebRouter.define({
  router: Projects,
  screens: { loading, notFound, error },
  pages: {
    home: { views: {
      ready: Page.template(home, (_, { el }) => el("p", {}, "Opening…")),
    } },
    shell: { views: { ready: layout } },
    project: { views: { ready: detail } },
    edit: { views: { ready: editor } },
  },
})`,
      },
      {
        id: "exercise-states",
        title: "Check each state independently",
        body: 'Open `/other` for the unknown-page screen, `/projects/atlas?tab=typo` for invalid search and `/projects/gone` for a missing record. To see the loading screen, add `Effect.delay("1 second")` to the fetch pipeline in `ProjectById` and reload Atlas with an empty cache. A failed secondary read stays in the region’s `ui.stream` error branch. A failed write belongs beside the form.',
      },
    ],
  },
]
