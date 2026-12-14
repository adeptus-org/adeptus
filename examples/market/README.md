# Market

Market is an Adeptus app that reads public data from Coinbase Exchange. Open the [catalog](http://localhost:5176/public-demo/) to filter USD trading pairs. Choose [BTC-USD](http://localhost:5176/public-demo/item/BTC-USD) to see a 24-hour summary and recent trades. Select **Watch live** to open a WebSocket. Leaving the live view closes the connection.

## Run locally

Install the workspace dependencies and build the framework from the repository root. Then run `npm run dev:ssr` in this directory. The server listens on port 5176 by default.

On a direct visit, the server renders the summary first and streams recent trades in the same HTTP response. When you follow a link in the app, the browser sends two GET requests to the Market server. One loads the quote and the other loads recent trades. If the trades request fails, **Retry trades** fetches only the trades.

| Command | What it does |
| --- | --- |
| `npm run dev` | Open the catalog in Vite+ with client-side rendering. |
| `npm run dev:ssr` | Serve the catalog and market summaries with server-side rendering. |
| `npm run build` | Build the browser assets in `dist/client` and the server in `dist/server`. |
| `npm start` | Run the built Node.js server on port 3000 or `PORT`. |
| `npm run preview` | Preview the production build with SSR, data endpoints and a Content Security Policy. |
| `npm run deploy` | Build Market and deploy the Worker and its assets to Cloudflare. |
| `npm test` | Test data fetching and SSR with local fixtures. |
| `npm run qa` | Check navigation and interactions in Chromium and WebKit. |
| `npm run qa:adoption` | Verify SSR hydration, form submissions and CSP using a temporary production build. |
| `npm run demo:stream` | Start a local demo that lets you control when trades arrive. |
| `npm run qa:stream` | Test streaming and hydration in Chromium and WebKit. |
| `npm run qa:live` | Check the integration against the live Coinbase API. |

Use the [shared Alchemy stack](../infra/README.md) to deploy this app with a D1 catalog. See [Market with Alchemy](alchemy-spike/README.md) for a standalone Worker that reads its catalog from Cloudflare D1.
