# Deploy the examples with Alchemy

This stack creates a static documentation site, Market with a D1 catalog, Playground with a Durable Object per visitor and two Supply Workers. Supply stores each cart in a SQLite-backed Durable Object. Alchemy connects the storefront to the API and injects its Cloudflare plugin into each Vite app.

Use Node.js 24.22 and an Alchemy profile authenticated for Cloudflare. Run these commands from the repository root. The separate lockfile keeps the deployment toolchain out of application installs.

```sh
npm ci
npm run build:docs
npm ci --prefix examples/infra
cd examples/infra
npm run typecheck
npm run plan -- --stage staging
npm run deploy -- --stage staging
```

Choose a unique stage for a new environment. Keep the same stage and local `.alchemy/` directory for subsequent deployments. Rebuild the framework after library edits and run `npm run build:docs` from the root after documentation changes. The three applications build directly from their own Vite configurations. The regular Cloudflare CLI deployment commands use separate Worker names.

## Check a deployment

Install Playwright Chromium at the repository root. From this directory, substitute the URLs printed by Alchemy for the variables below. The browser checks create an isolated test catalog and cart.

```sh
npm run test:live -- "$MARKET_URL" "$PLAYGROUND_URL" "$DOCS_URL"
SUPPLY_API_ORIGIN="$API_URL" SUPPLY_STOREFRONT_ORIGIN="$STOREFRONT_URL" npm run test:live --prefix ../supply
npm run plan -- --stage staging
```

The checks cover static routing, SSR, hydration, data reads, form submissions and visitor isolation. The final plan should show no changes. Orbit uses a custom Node WebSocket server and Weather is a local DevTools example. Both run in the workspace browser suites.
