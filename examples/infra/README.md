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

## Publish the public demos

The documentation site, Market, Playground and Supply run as public demos from the `demo` stage. The [release workflow](../../website/README.md#release-deployment) updates the documentation assets after npm publication. Keep `examples/infra/.alchemy/` for infrastructure changes. When updating the other demos, pass `--exclude Docs` to both plan and deploy so a local build cannot replace the published site. For initial setup, run these steps from the repository root:

1. Authenticate Alchemy for the Cloudflare account that will own the demos.
2. Deploy a long-lived stage on the public domain: `DOCS_ORIGIN=https://adeptus.run npm run build:docs && cd examples/infra && DEMO_DOMAIN=adeptus.run npm run deploy -- --stage demo`. `DEMO_DOMAIN` puts the documentation site on the zone's apex (with `www` redirecting to it) and Market, Playground, Supply and its API on `market.`, `playground.`, `supply.` and `supply-api.` subdomains; the zone must already be in the account. `DOCS_ORIGIN` makes `llms.txt` and the site's links absolute on that origin. Keep `examples/infra/.alchemy/` for later deployments. The stack prints the `docs`, `market`, `playground`, `api` and `storefront` URLs.
3. Run the checks in [Check a deployment](#check-a-deployment) against those URLs.
4. Link the URLs: add a **Live demo** column to the Examples table in the [repository README](../../README.md#examples), a `Live demo` line at the top of the [Market](../market/README.md) and [Supply](../supply/README.md) READMEs, and the public URLs in the documentation site's examples page (`website/src/examples.ts`, which lists local URLs today).

To deploy without Alchemy, each app also has a `cloudflare.config.ts` for the Cloudflare CLI: `npx cf auth login`, then `npm run deploy` in `website`, `examples/market` and `examples/playground`. Supply needs its API first: in `examples/supply`, run `npm run deploy:api`, export `SUPPLY_API_ORIGIN` with the API URL, then run `npm run deploy:storefront`. These Workers use other names than the stack (`adeptus-docs`, `adeptus-market`, `adeptus-playground`, `adeptus-supply` and `adeptus-supply-api`), and the CLI version of Market reads its catalog from Coinbase instead of D1.

## Check a deployment

Install Playwright Chromium at the repository root. From this directory, substitute the URLs printed by Alchemy for the variables below. The browser checks create an isolated test catalog and cart.

```sh
npm run test:live -- "$MARKET_URL" "$PLAYGROUND_URL" "$DOCS_URL"
SUPPLY_API_ORIGIN="$API_URL" SUPPLY_STOREFRONT_ORIGIN="$STOREFRONT_URL" npm run test:live --prefix ../supply
npm run plan -- --stage staging
```

The checks cover static routing, SSR, hydration, data reads, form submissions and visitor isolation. The final plan should show no changes. Orbit uses a custom Node WebSocket server and Weather is a local DevTools example. Both run in the workspace browser suites.
