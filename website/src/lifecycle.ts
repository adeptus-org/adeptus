import type { Article } from "./article-model"

export const lifecycle: Article = {
  slug: "request-lifecycle",
  title: "Request lifecycle",
  summary:
    "Follow a real visit to /docs/routes on this site, from the initial HTML document to the moment you click into the next guide.",
  group: "Architecture",
  sections: [
    {
      id: "first-request",
      title: "Inspect the first response",
      body: "Open [Pages and URLs](/docs/routes) in a new tab, open your browser's Network panel, filter by **Document**, and reload. Search the raw HTML response for `<h1`: the full article is already there, readable before any JavaScript executes.\n\nThis [documentation site](/docs/examples#docs) is itself an Adeptus app in `website`. In development, the dev server hands each request and the HTML shell to `render` in `src/entry.server.ts`. In production, that exact same `render` function runs once at build time to prerender static HTML files.",
    },
    {
      id: "match-the-url",
      subsection: true,
      title: "Match the URL to an article",
      body: 'In `src/paths.ts`, `/docs/:slug` maps to `articleRoute`, which decodes the final segment into `{ slug: "routes" }`. Because some static hosts automatically append a trailing slash, a second route maps `/docs/:slug/` using the exact same factory.',
      file: "website/src/paths.ts",
      code: `const articleAt = <const Id extends string>(id: Id) =>
  Route.define({
    id,
    params: Schema.Struct({ slug: Schema.String }),
    query: ({ params }) => Route.query(ArticleBySlug, params),
    onLoadError: "destination",
  })`,
    },
    {
      id: "load-and-render",
      subsection: true,
      title: "Turn the query result into HTML",
      body: '`ArticleBySlug` looks up `"routes"` in the site\'s article map and hands the matching article to the ready view as `page.data`. In `src/app.ts`, `Page.template` passes that article to `articlePage`, which renders the headings, sections, sidebar, and table of contents.\n\nThe server handler injects the rendered markup inside `#view` and writes a JSON hydration payload near the bottom of the document. Search the same response for `id="router-state"` to inspect what the browser receives, or read [the document shell](/docs/server-rendering#mark-the-document) to see how both markers work.',
    },
    {
      id: "hydrate",
      title: "Start the browser router",
      body: "Once the HTML arrives, `src/entry.client.ts` calls `start` with the same `app` definition and `hydrate: true`. When the current URL and session match the embedded payload, Adeptus adopts the existing DOM and cached data without re-fetching. Because these docs are public, they use `Session.anonymous`. See the [hydration guide](/docs/server-rendering#hydrate-the-client) to wire this up in your own app.",
    },
    {
      id: "next-link",
      subsection: true,
      title: "Follow the next link",
      body: "Keep the **Document** filter open in DevTools and click [Navigation](/docs/navigation) in the sidebar. Once the router has started in a browser with the Navigation API, it loads the guide and updates `#view` without requesting another HTML document. Switch to **All** to see any requests for the guide's JavaScript chunk.\n\nReload the page to see the document request for `/docs/navigation`. Each guide has its own HTML file, so links also work with JavaScript disabled. For content stored in a database, [Effect HTTP](/docs/http) shows how to fetch it during client navigation.",
    },
    {
      id: "missing-article",
      title: "Trace a missing article",
      body: "Start the [workspace docs app](/docs/examples#workspace) with `npm run dev:docs` and test the two URLs below. Both return HTTP 404 and render the same “Page not found” view, but they get there in two different ways:\n\n`/docs/unwritten` actually matches `/docs/:slug`. The lookup fails with `ArticleMissing`, and the `status` callback in `src/entry.server.ts` maps that typed error to HTTP 404. Because the route sets `onLoadError: \"destination\"`, a client-side click to a broken slug also lands on the error view at that URL.\n\n`/missing` doesn't match any route at all, so the router skips loaders and renders the `notFound` screen from `src/app.ts` directly. Whenever you're chasing down a 404, check the [route match](/docs/routes#build-a-link) first, then the [query failure](/docs/errors#choose-placement).",
      file: "Terminal",
      code: `curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:5178/docs/unwritten
curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:5178/missing`,
    },
  ],
}
