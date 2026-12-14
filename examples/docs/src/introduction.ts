import type { Article } from "./article-model"
import source from "../starter/src/app.ts?raw"
import config from "../starter/vite.config.ts?raw"
import manifest from "../starter/package.json?raw"
import types from "../starter/tsconfig.json?raw"

export const introduction: ReadonlyArray<Article> = [
  {
    slug: "quick-start",
    title: "Quick start",
    summary:
      "Run a two-page trail guide with server rendering, typed links, and browser navigation. All the application code lives in one file.",
    group: "Getting started",
    sections: [
      {
        id: "set-up",
        title: "Install the starter",
        body: "Use Node.js 24.22.0 and npm. [Download the starter](/downloads/trail-notes-0.1.3.tgz), open a terminal in your downloads folder, and unpack it. The archive includes `@adeptus/core` and the app’s Vite configuration. If you already have a Vite project, skip to [manual installation](/docs/quick-start#install-existing).",
        file: "Terminal",
        code: `mkdir trail-notes
tar -xzf trail-notes-0.1.3.tgz -C trail-notes --strip-components=1
cd trail-notes
npm install
npm run dev`,
      },
      {
        id: "run-locally",
        subsection: true,
        title: "Open the app",
        body: "Open the local URL Vite prints and click **Calima**. You'll land on `/trails/Calima` with the heading “Notes for Calima”. Reload the tab to confirm the URL stands on its own, then hit your browser's Back button to return to the list.",
        note: "Try loading `/trails/Calima` with JavaScript disabled. The heading and link still work. With JavaScript enabled, browsers with the Navigation API can follow the link without reloading the document.",
      },
      {
        id: "define-a-route",
        title: "Follow a URL through the app",
        body: "`Page.define` keeps the URL, loader, and view together. The home page calls `page.href(trail, { name: \"Calima\" })` to build a typed link. At `/trails/Calima`, the `trail` page decodes `params.name` and loads the heading. The view and the document title both read that string from `page.data`.\n\n`ssr: true` lets the server run this loader. `dataSchema` describes the public result sent to the browser so it can reuse the data during hydration. Keep private fields out of that result. `App.define` assembles the two pages into the app the plugin loads.",
        callout: {
          kind: "tip",
          body: "Try changing `Calima` to `Tatacoa` in both the link label and its route arguments, then click the link again. Both the address bar and the heading update together.",
        },
        file: "src/app.ts",
        code: source.trim(),
      },
      {
        id: "add-an-outlet",
        subsection: true,
        title: "Use the Vite defaults",
        body: "The starter already includes this config. `adeptus()` reads the `app` export in `src/app.ts`, generates the HTML shell and both entry modules, and builds the server and browser together. To add styles, create `src/style.css`.",
        file: "vite.config.ts",
        code: config.trim(),
      },
      {
        id: "mount-the-app",
        subsection: true,
        title: "Customize the defaults",
        body: "The generated browser entry calls `start` on `#view` with hydration enabled and disposes the mount on hot reload. To take control of one entry, add `src/entry.client.ts` or `src/entry.server.ts` and restart Vite. The [server rendering guide](/docs/server-rendering#mark-the-document) shows a custom `index.html` and both entries.",
      },
      {
        id: "build",
        title: "Check the production bundle",
        body: "Stop the dev server, check your types, and start the built app on Node. Open `http://127.0.0.1:3000/trails/Calima` directly. The server reads its browser assets from `dist/client` and runs the handler in `dist/server`. See [Build and deploy](/docs/deployment) for hosting, static HTML, and browser-only builds.",
        file: "Terminal",
        code: `npm run typecheck
npm run build
npm start`,
      },
      {
        id: "install-existing",
        title: "Manual installation",
        body: "[Download the core package](/downloads/adeptus-core-0.1.3.tgz) and place it next to `package.json`. Install it alongside Effect, copy `src/app.ts` from above, and add `adeptus()` to the plugins in `vite.config.ts`. Use the generated shell for a new app. If your project has an `index.html`, [configure the outlet and script](/docs/server-rendering#mark-the-document). Keep the archive available to CI while your manifest points to the local file.",
        file: "Terminal",
        code: `npm install ./adeptus-core-0.1.3.tgz effect@4.2.0`,
      },
      {
        id: "dependencies",
        subsection: true,
        title: "Dependencies",
        body: "The starter uses ESM. The `vite` alias makes the adapter and the Vite+ CLI resolve the same Vite build. The production server needs `@adeptus/core` and `effect`.",
        file: "package.json",
        code: manifest.trim(),
      },
      {
        id: "typescript",
        subsection: true,
        title: "Configure TypeScript",
        body: "Keep `strict` enabled so TypeScript checks route parameters, search schemas, and page data. The starter checks both the application and its Vite config.",
        file: "tsconfig.json",
        code: types.trim(),
      },
      {
        id: "next-steps",
        title: "Next steps",
        body: "Rename `:name` to `:slug` in `trail.path` without touching the schema and run `npm run typecheck`. TypeScript catches the mismatch. Undo the edit when you're done.\n\nRead [Directory structure](/docs/directory-structure) to see how files grow with your app, start building a nested project editor in [Route definitions](/docs/routes), or jump into stateful views in [Components and state](/docs/components). Each walkthrough starts from a fresh copy of Trail notes.",
      },
    ],
  },
  {
    slug: "concepts",
    title: "How Adeptus works",
    summary:
      "A route declares what data a page needs, a loader returns an Effect that knows how to get it, and the router handles timing, cancellation, and rendering.",
    group: "Architecture",
    sections: [
      {
        id: "effect",
        title: "Read an Effect type",
        body: "If you're new to Effect, you only need one type signature to read almost any Adeptus loader: `Effect.Effect<A, E, R>`. It describes a piece of work that succeeds with `A`, can fail with a typed error `E`, and expects services `R` from its environment.\n\nThe important mental shift is that a loader returns a *description* of work rather than starting a Promise right away. Adeptus runs it during navigation—which means if the user clicks somewhere else mid-flight, the router can interrupt the old work cleanly.\n\nUse `Effect.succeed` when you already have a value, and `Effect.gen` with `yield*` when you want to step through async work sequentially. Effect Schemas validate anything crossing a URL, HTTP, or hydration boundary. If you want to go deeper, the [Effect documentation](https://effect.website/docs/) covers the core library, and [Services and layers](/docs/services) shows how two pages share a service.",
        file: "A loader with no service requirements",
        code: `import { Effect } from "effect"

const title: Effect.Effect<string, never, never> =
  Effect.succeed("Trail notes")`,
      },
      {
        id: "lifecycle",
        title: "Trace a navigation",
        body: "When someone clicks a link, Adeptus matches the URL against the route tree and decodes any path and search parameters. An unknown path becomes `NotFound`; a known path with bad parameters becomes `Invalid`. If the route has a `guard`, it runs next and can redirect before any data is fetched.\n\nBy default, Adeptus waits for essential page data before updating the address bar so the user never flashes through a half-empty screen. If a page has a great loading state, you can opt into committing immediately instead—and secondary data can live in named `resources` that finish whenever they're ready. See the [request lifecycle](/docs/request-lifecycle) to watch this happen on this very site, or jump into [Navigation](/docs/navigation) and [Data loading](/docs/data-loading).",
      },
      {
        id: "boundaries",
        title: "Choose where the code runs",
        body: "Keep route definitions, schemas, and page templates in shared modules that both the server and browser can import. Remember that a loader may run in the browser after the initial server render, so database clients, secrets, and private APIs belong strictly in server-only modules. When the browser needs to call the same query during client navigation, [Effect HTTP](/docs/http) wires a browser fetcher to the server implementation using one shared contract.\n\nThe [starter](/docs/quick-start) renders on the server and hydrates in the browser. You can also [prerender public pages](/docs/deployment#static-hosts) or [serve a browser-only app](/docs/deployment#spa).",
      },
      {
        id: "other-frameworks",
        title: "Moving from another framework",
        body: "You don't have to rethink everything at once. Pick one real page you already know well, write down its URL, the data it needs, and which layout chrome should stay mounted across sibling clicks—that maps almost 1-to-1 to an Adeptus route, loader, and layout.",
      },
      {
        id: "from-next",
        subsection: true,
        title: "Coming from Next.js",
        body: "Where the [Next.js App Router](https://nextjs.org/docs/app/getting-started/layouts-and-pages) uses folders like `app/trails/[name]/page.tsx`, Adeptus puts `/trails/:name` explicitly in `Route.tree`, attaches a `params` schema to the route, and renders with `Page.template`. Shared `layout.tsx` files map to parent branches with a layout view and a child outlet—see [how nested layouts stay mounted](/docs/routes#nest-pages).",
      },
      {
        id: "from-react-router",
        subsection: true,
        title: "Coming from React Router",
        body: "If you're used to [route modules](https://reactrouter.com/start/framework/route-module), the mental model will feel familiar: move a loader into `Route.define`, read its result via `page.data`, and give each mutation a named intent bound through `ServerActions`. Instead of reloading everything blindly, you declare which queries go stale in [Actions and forms](/docs/actions). Because Adeptus templates build their own DOM trees, you'll port the view layer separately from your routing and data logic.",
      },
      {
        id: "from-tanstack",
        subsection: true,
        title: "Coming from TanStack Router",
        body: "Your [search parameter validation](https://tanstack.com/router/latest/docs/guide/search-params) moves straight into the route's `search` schema. Build links with `tree.href` and include the search fields that affect the result in your query arguments. The browser keeps eligible answers [in memory](/docs/cache) across navigations. Freshness determines when a return visit needs another read.",
      },
    ],
  },
]
