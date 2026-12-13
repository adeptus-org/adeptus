# Effect Router

Effect Router is a full-stack TypeScript router for Effect. Define typed routes, load their data with Effect, render the first page on the server, and continue navigating in the browser.

The [private pilot guide](docs/piloto-adopcion.md) exercises a session-scoped read and a form submission from an application that installs the local tarball.

## Documentation

The [English documentation site](examples/docs/) is itself an Effect Router app. Run it from the workspace root with Node.js 24.22.0.

```sh
npm ci
npm run dev:docs
```

Open the [documentation](http://localhost:5178/) or go straight to the [quick start](http://localhost:5178/docs/quick-start) to build your first page. To preview the static build in `examples/docs/dist`, run `npm run build:docs` followed by `npm run preview:docs`.

The [package README](packages/effect-router/README.md) lists the public imports for the core, browser and server adapters, templates, and optional Vite development server. The [earlier implementation guide in Spanish](docs/guia-del-router.md) covers the route lifecycle, services, and hydration in depth.

## Working in the repository

Use the Node.js version in `.node-version`. The workspace uses npm and pins VoidZero’s Vite+ toolchain. To build and verify a fresh checkout, run the following commands from the root.

```sh
npm ci
npm exec -- playwright install chromium webkit
npm run build
npm run check
npm run qa:package
```

Installation builds the framework. `npm run build` rebuilds the package and its example apps. `npm run check` runs lint, TypeScript, and Vitest. `npm run qa:package` creates a tarball, verifies its public exports in an external consumer, and builds each workspace example in a separate directory against that tarball.

Run Vite+ commands through `npm exec -- vp`. When editing the framework alongside an app, keep the package build running in a second terminal.

```sh
npm run dev --workspace effect-router
```

## Example applications

| Project | What to try | Command from the workspace root | Live demo |
| --- | --- | --- | --- |
| [Playground](examples/playground/) | Typed navigation, nested layouts and actions on your own copy of the catalog | `npm run dev:ssr` | [Project catalog](https://effect-router-playground.yo-617.workers.dev/) |
| [Market](examples/market/) | Live market data, server rendering, and streamed resources | `npm run dev:ssr --workspace @effect-router-example/market` | [Markets](https://effect-router-market.yo-617.workers.dev/public-demo/) |
| [Órbita](examples/orbit/README.md) | Compare SSR and CSR, reorder streamed responses, test HTTP caches and edit shared state over WebSockets alongside SSE telemetry | `npm run dev:orbit` | [Local monitor](http://localhost:5180/) |
| [Switchyard Supply](examples/supply/README.md) | A catalog and carousel, hydration, and an external API on Cloudflare | `npm run dev:supply` | [Product page](https://effect-router-supply.yo-617.workers.dev/products/survey-compass) |
| [Documentation](examples/docs/) | Prerendered guides and client-side navigation | `npm run dev:docs` | [Quick start](https://effect-router-docs.yo-617.workers.dev/docs/quick-start) |

Each example has its own package manifest, Vite configuration, and scripts. npm links its `effect-router` dependency to the local package. To try the framework outside the workspace before publication, run `npm pack --workspace effect-router` from the root and install the resulting tarball alongside Effect 4 in the consuming app.

To deploy one example to its Cloudflare Workers using a local release, run these commands from the repository root with an authenticated `cf` CLI.

```sh
npm pack --workspace effect-router
npm run deploy:demo -- supply ./effect-router-0.1.0.tgz
```

Use `docs`, `market`, `playground` or `supply` as the first argument. The command installs the archive in an isolated copy of the app, verifies its integrity and runs that app's deployment. Supply deploys its catalog API before the storefront.

### Verify the examples

```sh
npm run e2e
npm run qa:public
npm run qa:stream
npm run qa:orbit
npm run qa:supply
```

`npm run qa:public:live` exercises the live Coinbase services. The [Supply guide](examples/supply/README.md) explains how to test its two Workers.

## Market demo and Next.js comparison

Both implementations read public Coinbase Exchange data. Open `/public-demo/` for the catalog, `/public-demo/item/BTC-USD` for market statistics and the five latest trades, or `/public-demo/live/BTC-USD` for the WebSocket ticker. The catalog filter uses data already loaded in memory. Refresh buttons fetch the latest public data.

```sh
npm ci
npm ci --prefix examples/next-market
npx playwright install chromium webkit
```

Run each development server in its own terminal.

```sh
npm run dev:public                                      # Effect Router at http://localhost:5173/public-demo/
npm run dev:ssr --workspace @effect-router-example/market # Market SSR at http://localhost:5176/public-demo/
npm --prefix examples/next-market run dev               # Next.js at http://localhost:3000/public-demo/
```

```sh
npm run qa:public          # Browser scenarios with controlled responses and failures
npm run qa:public:live     # Effect Router REST, ticker, and hydration against Coinbase
npm run qa:compare         # Shared contracts and paired benchmarks of production builds
npm run qa:compare:live    # Both production builds against Coinbase in Chromium and WebKit
```

The comparison starts and stops its own servers. It writes samples and per-scenario observations to `docs/qa/benchmark.json`. Set `QA_PAIRS` to change the number of pairs and `QA_OUTPUT` to change the destination. Live Coinbase runs write to `docs/qa/live.json`. [QA and benchmark report](docs/qa/informe.md) · [Cross-framework test matrix](docs/qa/matriz-portable.md) · [Project test matrix](docs/qa-existing-matrix.md)

The [Next.js comparison notes](docs/qa/lecciones-nextjs-para-effect-router.md) describe the proposed improvements for Effect Router, the cases that motivated them, and how to test each change.

## Remix 3 comparison

The Remix version of the market app uses SSR, a `Frame` for trades that arrive after the initial response, and a subscription to the Coinbase ticker. Run the following commands from the workspace root to serve the [Remix demo on port 3103](http://localhost:3103/public-demo/).

```sh
npm ci --prefix examples/remix-market
npm run build --prefix examples/remix-market
npm start --prefix examples/remix-market
```

With the Playwright browsers installed, including Firefox, run `QA_FIREFOX=1 npm run qa:compare:remix` for the shared contracts and paired benchmark. Run `QA_FIREFOX=1 npm run qa:compare:remix:live` to test both apps against Coinbase. [Effect Router and Remix 3 results](docs/qa/comparativa-remix3.md) · [Cross-framework test matrix](docs/qa/matriz-portable.md)
