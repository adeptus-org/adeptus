import type { Article } from "./article-model"

export const structure: Article = {
  slug: "directory-structure",
  title: "Directory structure",
  summary:
    "Trail notes starts with two TypeScript files. Follow a change from the address bar to the page, then see where to put a second feature or a server entry.",
  group: "Getting started",
  sections: [
    {
      id: "project-root",
      title: "The project root",
      body: "Unpack the [Quick start](/docs/quick-start#set-up) project and open the folder that contains `package.json`. Run npm commands from here. Keep the bundled archive next to the manifest, since npm reads it when installing `@adeptus/core`.",
      file: "Trail notes",
      code: `trail-notes/
├── index.html
├── package.json
├── tsconfig.json
├── README.md
├── adeptus-core-0.1.0.tgz
└── src/
    ├── app.ts
    └── entry.client.ts`,
    },
    {
      id: "browser-entry",
      subsection: true,
      title: "The browser entry",
      body: "`index.html` loads `src/entry.client.ts` and provides a `<main>` element with the ID `view`. The entry imports the app from `src/app.ts` and calls `start` with `#view` as the target. If you rename the element, update the selector in the entry too.\n\nKeep code that depends on the browser here, such as reading a saved preference from `localStorage` before mounting the app.",
    },
    {
      id: "routes-and-pages",
      subsection: true,
      title: "Routes and pages",
      body: "Open `src/app.ts`. The `trail` route describes the `name` parameter and loads the heading. `Route.tree` assigns it a URL. The `detail` template shows the heading, and `WebRouter.define` connects that template to the route.\n\nTry changing `/trails/:name` to `/walks/:name` in the tree. Open the home page and follow Calima. The link now leads to `/walks/Calima` because `page.href` builds it from the route. The file names and the heading stay the same.",
    },
    {
      id: "split-a-feature",
      title: "Split a feature into modules",
      body: "When several pages share a layout, give the layout its own module. The [project editor](/docs/routes#nest-pages) keeps the project schema and loader in `src/project.ts`, maps paths in `src/routes.ts` and draws the shared navigation in `src/layout.ts`.\n\nFor a new editor screen, add the route to the tree, write its template in `src/views.ts` and [register the view](/docs/navigation#connect-the-pages) under its route ID in `src/app.ts`. You can move these modules into a feature folder by updating their imports.",
    },
    {
      id: "server-entry",
      title: "The server entry",
      body: "The [server rendering guide](/docs/server-rendering#handle-a-request) starts from a fresh copy of Trail notes. It adds `vite.config.ts` at the root and `src/entry.server.ts` to render incoming requests. Both entries import `src/app.ts`, so the browser and server use the same routes and templates.\n\nKeep private data access in modules imported only by the server entry. In [Effect HTTP](/docs/http#share-a-contract), `src/title.ts` defines the shared query and endpoint. The server supplies the read implementation, and the browser uses the endpoint for later navigations.",
    },
    {
      id: "tests-and-builds",
      title: "Tests and build output",
      body: "Put [route and rendering tests](/docs/testing#test-urls) in `test/` alongside `src/`. The starter’s `tsconfig.json` checks only `src`. Extend its `include` list as you add tests and Vite configuration.\n\nThe starter builds into `dist/`. The [two-entry build](/docs/deployment#build-both-entries) puts browser assets in `dist/client/` and the server handler in `dist/server/`. Serve the browser assets publicly and load the handler from your server process.",
      file: "tsconfig.json · include",
      code: `"include": ["src", "test", "vite.config.ts"]`,
    },
  ],
}
