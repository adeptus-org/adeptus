import type { Article } from "./article-model"

export const lifecycle: Article = {
  slug: "request-lifecycle",
  title: "Request lifecycle",
  summary:
    "Follow a visit to /docs/routes through this site. See how the first article reaches the browser and what happens when you follow a link to the next one.",
  group: "Architecture",
  sections: [
    {
      id: "first-request",
      title: "Inspect the first response",
      body: "Open [Route definitions](/docs/routes) in a new tab. In your browser’s Network panel, filter by Document and reload. Open the response for the page and search for `<h1`. You should find the article heading in the HTML, ready to read before JavaScript runs.\n\nThe [documentation app](/docs/examples#docs) lives in `examples/docs`. In development, its server passes the request and an HTML template to `render` in `src/entry.server.ts`. On a static host, you receive the output of that same function, which ran at build time.",
    },
    {
      id: "match-the-url",
      subsection: true,
      title: "Match the URL to an article",
      body: 'In `src/paths.ts`, the route tree maps `/docs/:slug` to `articleRoute`. The route decodes the last segment into `{ slug: "routes" }`. A second route handles the trailing slash that some static hosts append. Both use the same definition.',
      file: "src/paths.ts",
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
      body: '`ArticleBySlug` looks up `routes` in a map of articles. On success, the router passes that article to the ready view as `page.data`. In `src/app.ts`, `Page.template` hands the article to `articlePage`, which draws the heading, sections and navigation.\n\nThe server handler places the rendered page inside `#view` and adds a JSON payload near the end of the document. Search the same response for `id="router-state"` to see the data the browser receives. See [the document shell](/docs/server-rendering#mark-the-document) for the two insertion points.',
    },
    {
      id: "hydrate",
      title: "Start the browser router",
      body: "The browser loads `src/entry.client.ts` and calls `start` with the same app definition. With `hydrate: true`, Adeptus can adopt the rendered page and its data when the URL and session match. The docs use an anonymous session. The [hydration guide](/docs/server-rendering#hydrate-the-client) shows how to connect your own entry point.",
    },
    {
      id: "next-link",
      subsection: true,
      title: "Follow the next link",
      body: "Keep the Document filter active. On the Route definitions page, choose [Navigation](/docs/navigation) in the menu. In a browser with the Navigation API, the address and heading change without another document request. The running router matches `navigation`, reads that article from the map bundled with the app and renders it in the same outlet.\n\nTry reloading here. A new document request appears for `/docs/navigation`. That request also explains why an ordinary link still works with JavaScript disabled. If your articles live on a server, [Effect HTTP](/docs/http) shows how to fetch data during a client navigation.",
    },
    {
      id: "missing-article",
      title: "Trace a missing article",
      body: "Run the [workspace example](/docs/examples#workspace) with `npm run dev:docs`. Both requests below return HTTP 404 and show the same missing-page view. They take different paths through the app.\n\n`/docs/unwritten` matches the article route. The lookup fails with `ArticleMissing`, and the handler in `src/entry.server.ts` maps that failure to 404. The route’s `onLoadError` setting also lets a failed client navigation show the error at the destination URL.\n\n`/missing` matches no route. The router goes straight to the `notFound` screen in `src/app.ts`. When debugging a 404, check the [route match](/docs/routes#build-a-link) first, then the [query failure](/docs/errors#choose-placement).",
      file: "Terminal",
      code: `curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:5178/docs/unwritten
curl -s -o /dev/null -w '%{http_code}\\n' http://localhost:5178/missing`,
    },
  ],
}
