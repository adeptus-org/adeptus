import type { Article } from "./article-model"

export const examples: Article = {
  slug: "examples",
  title: "Examples",
  summary:
    "Try a tiny standalone starter or run any of the full apps inside the Adeptus workspace—every example imports the exact same public packages a real app uses.",
  group: "Reference",
  sections: [
    {
      id: "standalone",
      title: "Start without a checkout",
      body: "You don't need to clone the monorepo to try Adeptus. Run `npm create adeptus@latest trail-notes -- --template app` and follow the [Quick start](/docs/quick-start). Create a fresh project for each walkthrough: the [project editor](/docs/routes) adds nested layouts and forms, the [voting board](/docs/components) shows keyed component state, and the [trail report](/docs/server-rendering) streams a secondary query after the first paint.",
    },
    {
      id: "workspace",
      title: "Prepare the workspace examples",
      body: "The apps below live in `examples/` inside the source checkout. Run these two commands once from the repository root on Node.js 24.22.0—`npm ci` builds all three packages automatically. Run one example at a time and stop it with `Ctrl+C` before starting another.",
      file: "Terminal",
      code: `npm ci
npm exec -- playwright install chromium webkit`,
    },
    {
      id: "playground",
      subsection: true,
      title: "Playground · edit a project",
      body: "A [live demo](https://adeptusexamples-playground-demo-dnjudnfpuspaa66d.yo-617.workers.dev/) runs on Cloudflare. Open `http://localhost:5174/`, rename a project, and step back and forth through history. Compare `examples/playground/src/entry.client.ts` and `entry.server.ts`, or run `npm run e2e` to exercise the full catalog and form flows.",
      file: "Terminal",
      code: "npm run dev:ssr",
    },
    {
      id: "weather",
      subsection: true,
      title: "Weather · inspect a component",
      body: "Open the DevTools launcher, pick any element on screen, and walk its component ancestors against the source in `examples/weather/src`. See [DevTools](/docs/devtools) when you want the same inspector in your own app.",
      file: "Terminal",
      code: "npm run dev:weather",
    },
    {
      id: "orbit",
      subsection: true,
      title: "Orbit · compare rendering modes",
      body: "Run both servers in separate terminals and compare the first HTML response on ports `5180` (SSR) and `5181` (CSR). Experiment with out-of-order streamed resources and cross-tab updates—see `examples/orbit/src/live` for the transport and `examples/orbit/src/cache` for the HTTP cache lab.",
      file: "Two terminals",
      code: `npm run dev:orbit
npm run dev:orbit:csr`,
    },
    {
      id: "market",
      subsection: true,
      title: "Market · stream trades",
      body: "A [live demo](https://adeptusexamples-market-demo-icj2xj4bnvnt73lk.yo-617.workers.dev/public-demo/item/BTC-USD) runs on Cloudflare. Visit `http://localhost:5176/public-demo/item/BTC-USD` to watch the market summary render immediately while recent trades stream in separately. The dev server reads live Coinbase Exchange data; run `npm run qa:stream` from the root for a deterministic local test.",
      file: "Terminal",
      code: "npm run dev:ssr --workspace @adeptus-example/market",
    },
    {
      id: "supply",
      subsection: true,
      title: "Supply · hydrate a storefront",
      body: "A [live demo](https://adeptusexamples-supply-demo-cs7ptkzijvnnobkb.yo-617.workers.dev/products/survey-compass) runs on Cloudflare. Open `http://127.0.0.1:5183/products/survey-compass` and add an item to the bag. This command runs the catalog API in the same process with in-memory bags so you can compare the initial SSR response against subsequent client-side product fetches in the Network panel.",
      file: "Terminal",
      code: "SUPPLY_LOCAL_API=1 npm run dev:supply",
    },
    {
      id: "docs",
      subsection: true,
      title: "Documentation · prerender a site",
      body: "Build this very site and open `http://localhost:4178/docs/quick-start` with JavaScript disabled: every guide is a standalone HTML page. Trace how a slug flows through `examples/docs/src/paths.ts`, `src/view.ts`, and `prerender.mjs`, then turn JavaScript back on to use section search and client navigation.",
      file: "Terminal",
      code: `npm run build:docs
npm run preview:docs`,
    },
  ],
}
