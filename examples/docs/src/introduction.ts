import type { Article } from "./article-model"
import source from "../starter/src/app.ts?raw"
import client from "../starter/src/entry.client.ts?raw"
import shell from "../starter/index.html?raw"
import manifest from "../starter/package.json?raw"
import types from "../starter/tsconfig.json?raw"

export const introduction: ReadonlyArray<Article> = [
  {
    slug: "quick-start",
    title: "Quick start",
    summary:
      "Run a two-page TypeScript app, follow a typed link and change the data it loads. All the code below comes from the downloadable project.",
    group: "Start here",
    sections: [
      {
        id: "set-up",
        title: "Run Trail notes",
        body: "Use Node.js 24.22.0, npm and a browser with the Navigation API. [Download the starter](/downloads/trail-notes-0.1.0.tgz), open a terminal in your downloads directory and run these commands. The archive includes a local build of Adeptus 0.1.0. npm installs Effect and the development tools.",
        file: "Terminal",
        code: `mkdir trail-notes
tar -xzf trail-notes-0.1.0.tgz -C trail-notes --strip-components=1
cd trail-notes
npm install
npm run dev`,
      },
      {
        id: "run-locally",
        title: "Try a direct link",
        body: "Open the local URL printed by Vite. Select `Calima`. The URL should end in `/trails/Calima` and the heading should read “Notes for Calima”. Refresh the tab, then use Back. The list should appear again.\n\nThe starter runs in the browser. For HTML on the first request, follow [Server rendering](/docs/server-rendering). That guide also shows how to keep links usable in browsers without client navigation support.",
      },
      {
        id: "define-a-route",
        title: "Follow a URL through the app",
        body: "In `src/app.ts`, `Route.tree` assigns the path `/trails/:name` to `trail`. Its `params` schema decodes the segment. The loader returns an Effect whose value becomes `page.data` in the detail template. `WebRouter.define` connects each route ID to a page.\n\nChange `Calima` to `Tatacoa` in both the link text and its arguments. Follow the link again. Now try renaming only the path segment `:name` to `:slug` and run `npm run typecheck` in another terminal. The route’s schema still expects `name`. Undo that edit before continuing.",
        file: "src/app.ts",
        code: source.trim(),
      },
      {
        id: "add-an-outlet",
        title: "Give the router an outlet",
        body: "The browser entry runs as a module. The element with ID `view` is the outlet. The two comments reserve space for the HTML and hydration payload if you later add server rendering.",
        file: "index.html",
        code: shell.trim(),
      },
      {
        id: "mount-the-app",
        title: "Mount and dispose",
        body: "`start` mounts the app in the outlet and returns a handle for navigation, subscriptions and cleanup. Vite calls the disposal hook when it replaces the module during development.",
        file: "src/entry.client.ts",
        code: client.trim(),
      },
      {
        id: "build",
        title: "Check the production bundle",
        body: "Stop the dev server and run these commands. Open the preview URL at `/trails/Calima`. Serve the contents of `dist` from a static host that falls back to `index.html` for app paths. See [Build and deploy](/docs/deployment) for other hosting options.",
        file: "Terminal",
        code: `npm run typecheck
npm run build
npm run preview`,
      },
      {
        id: "install-existing",
        title: "Add Adeptus to an existing app",
        body: "Already have a TypeScript app? [Download the core package](/downloads/adeptus-0.1.0.tgz) and place it beside `package.json`. Use the local file because the [npm name](https://registry.npmjs.org/adeptus) belongs to a different project. Install it with the same Effect version as the starter. Copy the app and browser entry above, then add the outlet to your HTML. Keep the archive available to CI while your manifest references the local file.",
        file: "Terminal",
        code: `npm install ./adeptus-0.1.0.tgz effect@4.2.0`,
      },
      {
        id: "dependencies",
        title: "Inspect the dependencies",
        body: "The starter uses ESM. The `vite` alias makes the optional Vite adapter and the Vite+ CLI resolve the same build. The browser-only app needs only `adeptus` and `effect` at runtime.",
        file: "package.json",
        code: manifest.trim(),
      },
      {
        id: "typescript",
        title: "Configure TypeScript",
        body: "Use strict checking for route inference. Include any additional source directories, tests and Vite configuration as your application grows. Continue with [Route definitions](/docs/routes) for a guided project editor, or [Components and state](/docs/components) for an interactive board.",
        file: "tsconfig.json",
        code: types.trim(),
      },
    ],
  },
  {
    slug: "concepts",
    title: "How Adeptus works",
    summary:
      "Adeptus is a TypeScript web framework built on Effect. The same route tree drives links, data loading, server responses and browser navigation.",
    group: "Start here",
    sections: [
      {
        id: "effect",
        title: "Read an Effect type",
        body: "Read `Effect.Effect<A, E, R>` as a computation that can produce `A`, fail with `E` and require services `R`. A loader returns the computation. Adeptus runs it during navigation. This lets the router interrupt work when a different navigation takes over.\n\n`Effect.succeed` wraps a value you already have. Use `Effect.gen` to sequence operations with `yield*`. An Effect Schema describes what values can cross a URL, HTTP or hydration boundary. [Effect documentation](https://effect.website/docs/) covers the underlying programming model.",
        file: "A loader with no service requirements",
        code: `import { Effect } from "effect"

const title: Effect.Effect<string, never, never> =
  Effect.succeed("Trail notes")`,
      },
      {
        id: "lifecycle",
        title: "Trace a navigation",
        body: "A link points to a real address. The tree matches the path and decodes parameters and search fields. An unknown path produces `NotFound`. A known path with bad input produces `Invalid`. Guards can redirect before the loader runs.\n\nThe default navigation waits for essential data before changing the current address. A route can opt into immediate commitment with a loading view. Named resources let less important work finish later. See [Navigation](/docs/navigation) and [Data loading](/docs/data-loading).",
      },
      {
        id: "boundaries",
        title: "Choose where the code runs",
        body: "Keep route declarations, schemas and templates in shared modules. A loader can run in a browser, including after server rendering. Put database code and credentials in server-only modules. Use [Effect HTTP](/docs/http) to supply a browser fetcher and a server implementation of the same query.\n\nStart with the [client starter](/docs/quick-start) for an interactive tool. Add [server rendering](/docs/server-rendering) for first-request HTML, or prerender a finite set of public documents as this site does.",
      },
      {
        id: "from-next",
        title: "Coming from Next.js",
        body: "For a page like `app/trails/[name]/page.tsx` in the [Next.js App Router](https://nextjs.org/docs/app/getting-started/layouts-and-pages), put `/trails/:name` in `Route.tree`. Give `name` a schema on the route and draw the result with `Page.template`. Translate shared layouts to branches with a layout and child outlet. The [route guide](/docs/routes#nest-pages) shows how to keep the parent mounted.",
      },
      {
        id: "from-react-router",
        title: "Coming from React Router",
        body: "If you organize features as [route modules](https://reactrouter.com/start/framework/route-module), start by moving one loader into `Route.define`. Read its result as `page.data`. Give each write an intent and bind the server handler through `ServerActions`. Choose which reads become stale after a write in [Actions and forms](/docs/actions). Adeptus templates produce their own view trees, so port the rendering code separately from your application logic.",
      },
      {
        id: "from-tanstack",
        title: "Coming from TanStack Router",
        body: "Translate [search parameter validation](https://tanstack.com/router/latest/docs/guide/search-params) to the route’s `search` schema. Build URLs with `tree.href` and pass decoded search fields that change the result to the query as arguments. Choose a [cache](/docs/cache) explicitly if results should survive later navigations.",
      },
    ],
  },
]
