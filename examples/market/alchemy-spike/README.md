# Market with Alchemy

The catalog at `/public-demo/` reads three markets from Cloudflare D1. The [migration](migrations/0001_catalog.sql) generates a random revision once. The page and its data endpoint both show that revision, so you can check whether a deployment kept the same data. The market summaries and trades still use Coinbase.

## Run a standalone copy

Use Node.js 24.22.0 and npm. After installing workspace dependencies, run these commands from the repository root. The preparation script copies Market into a temporary directory and runs `npm install` there with a local tarball of `@adeptus/core`. Save the path printed by `pwd`.

```sh
npm run build:framework
app=$(sh examples/market/alchemy-spike/prepare.sh) && cd "$app"
pwd
npm run typecheck
npm run build
npm run preview
npm run dev
```

The preview runs the compiled Worker in Miniflare’s `workerd`, applies the migration to a temporary D1 database, verifies the HTML, data endpoint, JavaScript and CSS, then exits. The dev command starts the local Alchemy stack. Open `/public-demo/` on the URL Alchemy prints.

To test hydration and hot module replacement, open a second terminal in the temporary directory. If you need Chromium, run `npm exec -- playwright install chromium`. Replace the port below with the one Alchemy printed.

```sh
npm run qa:live -- http://localhost:1337
```

The test changes the heading in `src/catalog.view.ts`, checks that the browser updates without a page reload and that the Worker serves the new heading, then restores the file. Stop the server with Ctrl+C.

## How the Worker gets its data

The [stack](alchemy.run.ts) declares D1 and `Cloudflare.Website.Vite`. The [Vite config](vite.config.ts) lets Alchemy manage the SSR environment. A standalone `npm run build` loads the public Vite plugin from `@alchemy.run/cloudflare-runtime`. The [Worker](worker.ts) infers its bindings from `Cloudflare.InferEnv` and uses `MarketList.toLayer` to supply the same catalog to SSR and the data endpoint.

To try the native Effect integration, run `npm run dev:native` and open `/`. The [second stack](native.alchemy.run.ts) serves a single HTML document from its own Worker with a separate local database. During rendering, [the query](native.ts) reads the revision through `Cloudflare.D1.QueryDatabase` and supplies it to `ServerRouter.handler` through `Revision.toLayer`.

## Deploy Market

With Alchemy authenticated for Cloudflare, run `npm run deploy -- --stage staging` in the prepared project to create a Worker and a D1 database. Keep this directory and its local `.alchemy/` state for future deployments.

To check persistence, note the catalog revision, change the heading and deploy again from the same directory with the same stage. The revision on `/public-demo/` should match the initial value and the `status` field at `/public-demo/_data/list?args=%7B%7D`.

This example pins Alchemy `2.0.0-beta.88`, Effect `4.2.0` and Vite+ Core `8.4.0`. The [package manifest](dependencies.json) uses `overrides` to align Effect with Alchemy because Distilled `1.0.0-rc.23` packages declare Effect `~4.1.7`. The Worker compatibility date matches the version of `workerd` shipped with this Alchemy beta.
