import type { Article } from "./article-model"

export const structure: Article = {
  slug: "directory-structure",
  title: "Directory structure",
  summary:
    "Trail notes starts with just two TypeScript files. See where each piece lives, how a URL change flows through the app, and where to put new features or a server entry.",
  group: "Getting started",
  sections: [
    {
      id: "project-root",
      title: "The project root",
      body: "Once you unpack the [Quick start](/docs/quick-start#set-up) archive, you'll find a minimal project layout. Run all `npm` commands from this folder, and leave the `.tgz` archive beside `package.json` since npm installs `@adeptus/core` directly from it.",
      file: "Trail notes",
      code: `trail-notes/
├── vite.config.ts
├── package.json
├── tsconfig.json
├── README.md
├── adeptus-core-0.1.0.tgz
└── src/
    └── app.ts`,
    },
    {
      id: "browser-entry",
      subsection: true,
      title: "The Vite plugin",
      body: "`vite.config.ts` registers `adeptus()`. During development the plugin serves a generated document with a `<main id=\"view\">` outlet. Its browser entry imports `app` from `src/app.ts` and hydrates that outlet. Add `src/style.css` for a global stylesheet.\n\nIf you need to perform extra work before mounting, add a [custom browser entry](/docs/server-rendering#hydrate-the-client) in `src/entry.client.ts` and restart Vite.",
    },
    {
      id: "routes-and-pages",
      subsection: true,
      title: "Routes and pages",
      body: "In `src/app.ts`, `Page.define` gives `trail` its URL pattern, parameter schema, loader, title, and view. `App.define` registers it alongside `home`.\n\nChange `/trails/:name` to `/walks/:name` in the `trail` definition. Open the home page and click Calima. The link automatically points to `/walks/Calima` because `page.href` builds the URL from the page and its parameters.",
    },
    {
      id: "split-a-feature",
      title: "Split a feature into modules",
      body: "Move a page into its own module when it gets long. Export the page, import it in `src/app.ts`, and keep it in the same `App.define` list.\n\nFor nested layouts the [project editor walkthrough](/docs/routes#nest-pages) uses the underlying `Route.tree` and `WebRouter.define` APIs. The schema and loader live in `src/project.ts`, path mapping lives in `src/routes.ts`, and shared navigation lives in `src/layout.ts`. The views in `src/views.ts` are [registered by route ID](/docs/navigation#connect-the-pages).",
    },
    {
      id: "server-entry",
      title: "The server entry",
      body: "The default server entry renders `src/app.ts` for each request. To supply a session or server services, add [a custom server entry](/docs/server-rendering#handle-a-request) in `src/entry.server.ts` and restart Vite.\n\nKeep database clients and secrets in modules imported only by the server entry. In [Effect HTTP](/docs/http#share-a-contract), `src/title.ts` holds the shared query contract while the server supplies the real implementation and the browser talks to it over an endpoint.",
    },
    {
      id: "tests-and-builds",
      title: "Tests and build output",
      body: "Place [route and rendering tests](/docs/testing#test-urls) in `test/` next to `src/` and add it to `tsconfig.json`.\n\n`npm run build` writes the browser assets to `dist/client/` and the server to `dist/server/`. Keep the server files and the raw document shell private. See [Build and deploy](/docs/deployment#build-both-entries).",
      file: "tsconfig.json · include",
      code: `"include": ["src", "test", "vite.config.ts"]`,
    },
  ],
}
