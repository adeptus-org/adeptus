import type { Article } from "./article-model"

export const examples: Article = {
  slug: "examples",
  title: "Examples",
  summary:
    "Run a small app on its own or explore a complete application in the Adeptus workspace. Each example imports the same public packages as a consumer.",
  group: "Reference",
  sections: [
    {
      id: "standalone",
      title: "Start without a checkout",
      body: "[Download Trail notes](/downloads/trail-notes-0.1.0.tgz) and follow the [quick start](/docs/quick-start). Make a fresh copy for each tutorial. The [project editor](/docs/routes) connects nested routes to an action. The [voting board](/docs/components) demonstrates keyed components. The [trail report](/docs/server-rendering) streams a second query after the initial heading.",
    },
    {
      id: "workspace",
      title: "Prepare the workspace examples",
      body: "The following examples require the source checkout. Run these commands once in its root with Node.js 24.22.0. Installation builds all three local packages. Start one app at a time and stop it with Ctrl+C before starting the next.",
      file: "Terminal",
      code: `npm ci
npm exec -- playwright install chromium webkit`,
    },
    {
      id: "playground",
      subsection: true,
      title: "Playground · edit a project",
      body: "Open `http://localhost:5174/`, edit a project, and move back through history. Compare the browser and server entries in `examples/playground/src`. Use `npm run e2e` to exercise the catalog and form flows.",
      file: "Terminal",
      code: "npm run dev:ssr",
    },
    {
      id: "weather",
      subsection: true,
      title: "Weather · inspect a component",
      body: "Open the DevTools panel and select an element on the page. Compare its ancestors with the definitions in `examples/weather/src`. See [DevTools](/docs/devtools) to add the inspector to your own app.",
      file: "Terminal",
      code: "npm run dev:weather",
    },
    {
      id: "orbit",
      subsection: true,
      title: "Órbita · compare rendering modes",
      body: "Run these in separate terminals. Compare the first HTML response on ports 5180 and 5181. Experiment with out-of-order resources and observe updates from a second tab. See `examples/orbit/src/live` for the transport and `examples/orbit/src/cache` for the HTTP cache lab.",
      file: "Two terminals",
      code: `npm run dev:orbit
npm run dev:orbit:csr`,
    },
    {
      id: "market",
      subsection: true,
      title: "Market · stream trades",
      body: "Open `http://localhost:5176/public-demo/item/BTC-USD`. The summary and recent trades can arrive separately. The dev server reads Coinbase Exchange data. For a controlled test with local responses, use `npm run qa:stream` from the root.",
      file: "Terminal",
      code: "npm run dev:ssr --workspace @adeptus-example/market",
    },
    {
      id: "supply",
      subsection: true,
      title: "Supply · hydrate a storefront",
      body: "Open `http://127.0.0.1:5183/products/survey-compass` and add a product to the bag. This command serves the catalog API in the same process and keeps bags in memory. Compare the server’s first response to later product requests in the Network panel.",
      file: "Terminal",
      code: "SUPPLY_LOCAL_API=1 npm run dev:supply",
    },
    {
      id: "docs",
      subsection: true,
      title: "Documentation · prerender a site",
      body: "Open `http://localhost:4178/docs/quick-start` with scripting disabled. Each guide is a complete HTML document. In `examples/docs`, follow a slug through `src/paths.ts`, `src/view.ts` and `prerender.mjs`. Enable JavaScript to search individual sections and navigate between documents.",
      file: "Terminal",
      code: `npm run build:docs
npm run preview:docs`,
    },
  ],
}
