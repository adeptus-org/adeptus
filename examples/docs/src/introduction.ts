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
      "Build a trail guide with two pages. You’ll start the app, follow a link to Calima and see how a URL becomes the heading on the page.",
    group: "Getting started",
    sections: [
      {
        id: "set-up",
        title: "Install the starter",
        body: "You’ll need Node.js 24.22.0, npm and a browser with the Navigation API. The starter, Trail notes, includes the Adeptus core package. For an existing TypeScript project, skip to [manual installation](/docs/quick-start#install-existing).\n\n[Download the starter](/downloads/trail-notes-0.1.0.tgz). Open a terminal in your downloads directory and run the following commands.",
        file: "Terminal",
        code: `mkdir trail-notes
tar -xzf trail-notes-0.1.0.tgz -C trail-notes --strip-components=1
cd trail-notes
npm install
npm run dev`,
      },
      {
        id: "run-locally",
        subsection: true,
        title: "Open the app",
        body: "Open the local URL printed by Vite and follow the Calima link. You should see “Notes for Calima” at `/trails/Calima`. Refresh the tab, then use Back to return to the list.",
        note: "The starter renders in the browser. For a page that readers can open before JavaScript loads, follow [Server rendering](/docs/server-rendering).",
      },
      {
        id: "define-a-route",
        title: "Follow a URL through the app",
        body: "Open `src/app.ts`. The path `/trails/:name` matches the address you just visited. The route’s schema decodes `Calima` into `params.name`. The loader uses that name to build the heading.\n\nThe detail template reads the heading as `page.data`. At the bottom of the file, `WebRouter.define` connects each route ID to its template.",
        note: "Change `Calima` to `Tatacoa` in both the link text and its arguments. Follow the link again. The URL and heading should both change.",
        file: "src/app.ts",
        code: source.trim(),
      },
      {
        id: "add-an-outlet",
        subsection: true,
        title: "Give the router an outlet",
        body: "The browser entry runs as a module. The element with ID `view` is the outlet. The two comments reserve space for the HTML and hydration payload if you later add server rendering.",
        file: "index.html",
        code: shell.trim(),
      },
      {
        id: "mount-the-app",
        subsection: true,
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
        title: "Manual installation",
        body: "Already have a TypeScript app? [Download the core package](/downloads/adeptus-core-0.1.0.tgz) and place it beside `package.json`. Use the local file until `@adeptus/core` is published. Install it with the same Effect version as the starter. Copy the app and browser entry above, then add the outlet to your HTML. Keep the archive available to CI while your manifest references the local file.",
        file: "Terminal",
        code: `npm install ./adeptus-core-0.1.0.tgz effect@4.2.0`,
      },
      {
        id: "dependencies",
        subsection: true,
        title: "Dependencies",
        body: "The starter uses ESM. The `vite` alias makes the optional Vite adapter and the Vite+ CLI resolve the same build. The browser-only app needs only `@adeptus/core` and `effect` at runtime.",
        file: "package.json",
        code: manifest.trim(),
      },
      {
        id: "typescript",
        subsection: true,
        title: "Configure TypeScript",
        body: "Use strict checking for route inference. Include additional source directories, tests and Vite configuration as your application grows.",
        file: "tsconfig.json",
        code: types.trim(),
      },
      {
        id: "next-steps",
        title: "Next steps",
        body: "Explore the [directory structure](/docs/directory-structure) to see where each part belongs. Try renaming only the path segment `:name` to `:slug` and run `npm run typecheck`. TypeScript will flag the mismatch with the schema. Undo the edit before continuing.\n\nTo build a project editor, start with [Route definitions](/docs/routes) and work through [Actions and forms](/docs/actions). For an interactive voting board, start with [Components and state](/docs/components). Each tutorial uses a fresh copy of Trail notes.",
      },
    ],
  },
  {
    slug: "concepts",
    title: "How Adeptus works",
    summary:
      "A route describes the data a page needs. A loader returns an Effect that can supply it. The router runs that Effect and passes the result to the page when it’s ready.",
    group: "Architecture",
    sections: [
      {
        id: "effect",
        title: "Read an Effect type",
        body: "Read `Effect.Effect<A, E, R>` as a computation that can produce `A`, fail with `E` and require services `R`. A loader returns the computation. Adeptus runs it during navigation. This lets the router interrupt work when a different navigation takes over.\n\n`Effect.succeed` wraps a value you already have. Use `Effect.gen` to sequence operations with `yield*`.\n\nAn Effect Schema describes what values can cross a URL, HTTP or hydration boundary. [Effect documentation](https://effect.website/docs/) covers the underlying programming model. See [Services and layers](/docs/services) for an example of a service that two pages share.",
        file: "A loader with no service requirements",
        code: `import { Effect } from "effect"

const title: Effect.Effect<string, never, never> =
  Effect.succeed("Trail notes")`,
      },
      {
        id: "lifecycle",
        title: "Trace a navigation",
        body: "A link points to a real address. The tree matches the path and decodes parameters and search fields. An unknown path produces `NotFound`. A known path with bad input produces `Invalid`. Guards can redirect before the loader runs.\n\nThe default navigation waits for essential data before changing the current address. A route can opt into immediate commitment with a loading view. Named resources let less important work finish later. Follow the [request lifecycle](/docs/request-lifecycle) on this site, then try [Navigation](/docs/navigation) and [Data loading](/docs/data-loading).",
      },
      {
        id: "boundaries",
        title: "Choose where the code runs",
        body: "Keep route declarations, schemas and templates in shared modules. A loader can run in a browser, including after server rendering. Put database code and credentials in server-only modules. Use [Effect HTTP](/docs/http) to supply a browser fetcher and a server implementation of the same query.\n\nStart with the [client starter](/docs/quick-start) for an interactive tool. Add [server rendering](/docs/server-rendering) for first-request HTML, or prerender a finite set of public documents as this site does.",
      },
      {
        id: "other-frameworks",
        title: "Moving from another framework",
        body: "Pick one page you know well. Write down its URL, the data it reads and what should stay mounted as you move to a sibling page. Those choices give you a starting point for the route, loader and layout.",
      },
      {
        id: "from-next",
        subsection: true,
        title: "Coming from Next.js",
        body: "For a page like `app/trails/[name]/page.tsx` in the [Next.js App Router](https://nextjs.org/docs/app/getting-started/layouts-and-pages), put `/trails/:name` in `Route.tree`. Give `name` a schema on the route and draw the result with `Page.template`. Translate shared layouts to branches with a layout and child outlet. The [route guide](/docs/routes#nest-pages) shows how to keep the parent mounted.",
      },
      {
        id: "from-react-router",
        subsection: true,
        title: "Coming from React Router",
        body: "If you organize features as [route modules](https://reactrouter.com/start/framework/route-module), start by moving one loader into `Route.define`. Read its result as `page.data`. Give each write an intent and bind the server handler through `ServerActions`. Choose which reads become stale after a write in [Actions and forms](/docs/actions). Adeptus templates produce their own view trees, so port the rendering code separately from your application logic.",
      },
      {
        id: "from-tanstack",
        subsection: true,
        title: "Coming from TanStack Router",
        body: "Translate [search parameter validation](https://tanstack.com/router/latest/docs/guide/search-params) to the route’s `search` schema. Build URLs with `tree.href` and pass decoded search fields that change the result to the query as arguments. Choose a [cache](/docs/cache) explicitly if results should survive later navigations.",
      },
    ],
  },
]
