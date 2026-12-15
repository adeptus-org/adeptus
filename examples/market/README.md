# Market

Live demo: [the catalog on Cloudflare](https://market.adeptus.run/public-demo/).

Market is an Adeptus app that reads public data from Coinbase Exchange. Open the [catalog](http://localhost:5176/public-demo/) to filter USD trading pairs. Choose [BTC-USD](http://localhost:5176/public-demo/item/BTC-USD) to see a 24-hour summary and recent trades. Select **Watch live** to open a WebSocket. Leaving the live view closes the connection.

## Run locally

Install the workspace dependencies and build the framework from the repository root. Then run `npm run dev:ssr` in this directory. The server listens on port 5176 by default.

On a direct visit, the server renders the summary first and streams recent trades in the same HTTP response. When you follow a link in the app, the browser sends two GET requests to the Market server. One loads the quote and the other loads recent trades. If the trades request fails, **Retry trades** fetches only the trades.

| Command               | What it does                                                                         |
| --------------------- | ------------------------------------------------------------------------------------ |
| `npm run dev`         | Open the catalog in Vite+ with client-side rendering.                                |
| `npm run dev:ssr`     | Serve the catalog and market summaries with server-side rendering.                   |
| `npm run build`       | Build the browser assets in `dist/client` and the server in `dist/server`.           |
| `npm start`           | Run the built Node.js server on port 3000 or `PORT`.                                 |
| `npm run preview`     | Preview the production build with SSR, data endpoints and a Content Security Policy. |
| `npm run deploy`      | Build Market and deploy the Worker and its assets to Cloudflare.                     |
| `npm test`            | Test data fetching and SSR with local fixtures.                                      |
| `npm run qa`          | Check navigation and interactions in Chromium and WebKit.                            |
| `npm run demo:stream` | Start a local demo that lets you control when trades arrive.                         |
| `npm run qa:stream`   | Test streaming and hydration in Chromium and WebKit.                                 |
| `npm run qa:live`     | Check the integration against the live Coinbase API.                                 |

## How it is built

| File                                         | What it declares                                                                                                                                                                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`                                 | The pages with `Page.define` and `App.define`: their addresses, data, the `refresh` form and the endpoints the browser reads (`queries`).                                                                                                                      |
| `src/app.server.ts`                          | The Coinbase reads as `appLayer`, built once per server, and the server `options`: a per-request memory cache and the status of a failed data request.                                                                                                         |
| `src/detail.actions.server.ts`               | The server side of **Refresh quote**, bound with `ServerActions.bind`. It works with and without JavaScript.                                                                                                                                                   |
| `src/live.ts`, `src/live.view.ts`            | The live view: a page service holds the session, and the panel runs the WebSocket stream for as long as it is on screen.                                                                                                                                       |
| `src/entry.server.ts`, `src/entry.client.ts` | The entries the plugin would generate, written out so that the adoption checks in `scripts/adoption` and the Alchemy Worker can build the server without the plugin. The browser entry also explains what still works in a browser without the Navigation API. |

## Deploy

Market is one of the public demos. Nothing in this repository deploys it automatically. Deploy it in either of these ways:

- With the [shared Alchemy stack](../infra/README.md), which also creates the D1 catalog. [Market with Alchemy](alchemy/README.md) describes the Worker it deploys, which reads its catalog from Cloudflare D1.
- With the Cloudflare CLI. From this directory, run `npx cf auth login`, then `npm run deploy`. This builds the Worker with `vp build --mode cloudflare` and deploys `cloudflare.config.ts` (Worker `adeptus-market`) to `workers.dev`.
