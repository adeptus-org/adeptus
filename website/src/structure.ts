import type { Article } from "./article-model"

export const structure: Article = {
  slug: "directory-structure",
  project: "trail-notes",
  title: "Directory structure",
  summary:
    "The `app` starter defines both pages in `src/app.ts` and keeps server services in `src/app.server.ts`. See where each piece lives, how a URL change flows through the app, and where to put new features, server services or a custom entry.",
  group: "Getting started",
  sections: [
    {
      id: "project-root",
      title: "The project root",
      body: "`npm create adeptus@latest trail-notes -- --template app` from the [Quick start](/docs/quick-start#set-up) writes this layout. Run all `npm` commands from this folder. `src/.adeptus/` appears after `npm run typecheck` or the first `npm run dev`: it holds generated server imports and stays out of Git.",
      file: "trail-notes/",
      code: `trail-notes/
├── AGENTS.md          instructions for coding agents
├── CLAUDE.md          imports AGENTS.md
├── .gitignore        local dependencies, builds and generated files
├── .mcp.json          the DevTools MCP endpoint of the dev server
├── README.md
├── package.json
├── tsconfig.json
├── vite.config.ts     adeptus({ devtools: true })
└── src/
    ├── app.ts         pages and the app
    ├── app.server.ts  server-only services
    ├── app.test.ts    a navigation test
    ├── server.test.ts  a server rendering test
    └── style.css`,
    },
    {
      id: "browser-entry",
      subsection: true,
      title: "The Vite plugin",
      body: '`vite.config.ts` registers `adeptus()`. During development the plugin serves a generated document with a `<main id="view">` outlet. Its browser entry imports `app` from `src/app.ts` and hydrates that outlet. Add `src/style.css` for a global stylesheet.\n\nIf you need to perform extra work before mounting, add a [custom browser entry](/docs/server-rendering#hydrate-the-client) in `src/entry.client.ts` and restart Vite.',
    },
    {
      id: "routes-and-pages",
      subsection: true,
      title: "Routes and pages",
      body: "In `src/app.ts`, `Page.define` gives `trail` its URL pattern, parameter schema, loader, title, and view. `App.define` registers it alongside `home`.\n\nChange `/trails/:name` to `/walks/:name` in the `trail` definition. Open the home page and click Calima. The link automatically points to `/walks/Calima` because `page.href` builds the URL from the page and its parameters.",
    },
    {
      id: "share-a-layout",
      title: "Share a layout",
      body: "In `src/app.ts`, replace the final `App.define` call to show a header on every page. The layout keeps its own view while `outlet()` displays the active child. Child pages keep their full paths, so links to them stay the same. The page with the layout’s own path becomes its index. You can also put one layout inside another.",
      file: "src/app.ts · replace app",
      code: `const guide = App.layout({
  path: "/",
  pages: [home, trail],
  view: (_, { el, outlet }) =>
    el("section", {}, el("header", {}, "Trail guide"), outlet()),
})

export const app = App.define({ pages: [guide] })`,
    },
    {
      id: "layout-links",
      subsection: true,
      title: "Link to a nested page",
      body: "For a path like `/teams/:team`, use the same parameter schema in the layout and each child. For a query field required by a layout, use `app.href` to check the entire address. Within a view, `page.href` knows the fields on the target page. Share a single `const search = { lang: Schema.String }` between the layout and its pages to pass the current language with `page.href(home, { search: page.search })`.",
    },
    {
      id: "split-a-feature",
      title: "Split a feature into modules",
      body: "Move a page into its own module when it gets long. Export the page, import it in `src/app.ts`, and keep it in the same `App.define` list.\n\nThe [project editor walkthrough](/docs/routes#nest-pages) keeps one page per module: the detail page in `src/project.ts`, the editor in `src/editor.ts`, and the layout that holds them in `src/layout.ts`, [registered in `src/app.ts`](/docs/navigation#connect-the-pages). When the routes must exist without their views, declare them in a module of their own with [Route trees and WebRouter](/docs/route-tree).",
    },
    {
      id: "server-entry",
      title: "The server entry",
      body: "The default server entry renders `src/app.ts` for each request. Export `queries` from that module to connect the browser to the corresponding endpoints. You can add browser services with `export const client = { provide: myLayer }`. The generated client makes the query services available to your layer and keeps the other queries connected if you override one. For dependencies, export them from `src/app.server.ts`: `appLayer` for services built once per server entry, such as a database pool, and `services`, a Layer or a function from `Request` to a Layer, for those built for each request, such as the session. Add [form handlers](/docs/actions#action-writers) in `src/**/*.actions.server.ts`. For extra HTTP routes, export `routes` from `src/app.server.ts` as [an Effect HttpRouter Layer](/docs/http#live-events). Use `Layer.mergeAll` to combine routes and `apiPrefixes` to declare custom paths. This keeps the generated service checks and action bindings. A [custom server entry](/docs/server-rendering#handle-a-request) in `src/entry.server.ts` takes precedence.\n\nKeep database clients and secrets in modules imported only by the server entry. In [Effect HTTP](/docs/http#share-a-contract), `src/title.ts` holds the shared query contract while the server supplies the real implementation and the browser talks to it over an endpoint.",
    },
    {
      id: "server-reloads",
      subsection: true,
      title: "Server entries can overlap in development",
      body: "When Vite replaces the server entry after an edit, the next request can build a new `appLayer` while the old entry still serves requests. The old entry keeps its services and scoped fibers until its last response ends or disconnects. An open [SSE stream](/docs/http#live-events) can delay `dispose` indefinitely.\n\nFor exclusive access to a log directory, run one process outside Vite that loads the files and serializes writes. Give each entry a client in `appLayer` and send reads and writes through it. A lock created inside `appLayer` only coordinates requests to that entry.",
    },
    {
      id: "tests-and-builds",
      title: "Tests and build output",
      body: "Place [route and rendering tests](/docs/testing#test-urls) in `test/` next to `src/` and add it to `tsconfig.json`.\n\n`npm run build` writes the browser assets to `dist/client/` and the server to `dist/server/`. Keep the server files and the raw document shell private. See [Build and deploy](/docs/deployment#build-both-entries).",
      file: "tsconfig.json · include",
      code: `"include": ["src", "src/.adeptus/*.ts", "test", "*.ts"]`,
    },
  ],
}
