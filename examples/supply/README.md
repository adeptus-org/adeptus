# Switchyard Supply

Live demo: [the storefront on Cloudflare](https://adeptusexamples-supply-demo-cs7ptkzijvnnobkb.yo-617.workers.dev/).

Switchyard is a storefront built with Adeptus. Its catalog includes 14 fictional products and 23 local WebP images. Each page is a `Page.define` in [`src/app.ts`](src/app.ts), grouped under the shop's `App.layout`: its URL, its query, its view, and the cart forms every page can submit. The server and the browser run the same definition.

## How it is put together

| File                                                                       | What it holds                                                                                                             |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [`src/app.ts`](src/app.ts)                                                 | The pages, the shop and product layouts, and the cart forms declared once on the shop.                                    |
| [`src/actions/cart.actions.server.ts`](src/actions/cart.actions.server.ts) | The cart writes, bound with `ServerActions.bind`. A native POST opens the cart page.                                      |
| [`src/app.server.ts`](src/app.server.ts)                                   | What each request reads with: the shopper's session, the inventory `Transport` and the public config.                     |
| [`src/server/storefront.ts`](src/server/storefront.ts)                     | The server entry: `createServerEntry` once per host, plus the inventory under `/api` and the product images under `/art`. |
| [`src/entry.server.ts`](src/entry.server.ts)                               | That entry on Node, for `vp dev` and `node dist/server/start.mjs`.                                                        |
| [`cloud/storefront/worker.ts`](cloud/storefront/worker.ts)                 | The same entry on Cloudflare Workers, through `createWorker`.                                                             |

The app keeps its own `src/entry.server.ts` because two of its paths are neither pages, queries nor forms: the inventory API, local or proxied, and the image network lab. The entry also resolves the shopper's bag cookie before any read, so the document, its parallel reads and its public config agree on one session.

## Run locally

Install the workspace dependencies from the repository root with `npm ci`. In this directory, start the development server.

```sh
npm run dev
```

Open [127.0.0.1:5183](http://127.0.0.1:5183). The local API runs in the same process and keeps carts in memory. Pass `-- --port 5184` to select another port. Set `SUPPLY_API_ORIGIN` to your deployed API URL to use a remote API, or set `SUPPLY_LOCAL_API=1` to force the local one.

For a production build, run the following commands. The Node server listens on `127.0.0.1:3000`. Set `HOST` and `PORT` to change that, and the public `ORIGIN` behind a proxy.

```sh
npm run build
npm start
```

## Deploy to Cloudflare

The storefront Worker renders a product page by querying the API Worker over HTTPS. The initial document contains the product details. Hydration preserves the product DOM and reuses the server response. Subsequent product selections request details directly from the API. The catalog contains summaries, while each detail includes variant prices, images and inventory.

The storefront uses a first-party cart cookie. Browser writes pass through the storefront Worker to the API. A Durable Object backed by SQLite serializes updates and stores each cart. Checkout, gift card delivery and newsletter signup are simulated. The storefront Worker needs the `nodejs_compat` compatibility flag, because it derives each shopper's public cache identity with `node:crypto`.

The [Alchemy stack](../infra/README.md) provisions both Workers, binds the cart namespace and passes the API URL to the storefront.

For a direct CLI deployment, sign in with `cf auth login` and review the Worker names in `cloud/api/cloudflare.config.ts` and `cloudflare.config.ts`. Deploy the API first, then set its URL before deploying the storefront.

```sh
npm run deploy:api
export SUPPLY_API_ORIGIN=https://your-api.workers.dev
npm run deploy:storefront
```

The storefront deployment builds the client and server together. Images, CSS and JavaScript come from the storefront Worker.

## Try these routes

| Route                                              | What to try                                                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                | Drag the surface or use the arrow keys. Scroll to pan, then pinch or use the controls to zoom. Surface and Rows share the URL. Back restores the previous position. |
| `/collections/field-kit` and `/categories/apparel` | Watch the title, color and products change as the API confirms inventory. The two price bounds use `filter.v.price.gte` and `filter.v.price.lte`.                   |
| `/products/mile-marker-tee?Size=Medium`            | Inspect images, variants and carousel links in the first document. Changing size replaces the current history entry. Extra large is out of stock.                   |
| `/search?q=radio` and `/stickers`                  | Search terms appear in the URL. The sticker tray opens over the catalog and links to individual products.                                                           |
| `/cart`                                            | Open the cart from the header for an overlay or visit the URL for a full page. Quantities and totals survive a reload.                                              |
| `/products/digital-gift-card` and `/checkout`      | Choose one of six amounts, a recipient, a message and a delivery date. Review the simulated order locally.                                                          |
| `/about`, `/faq` and `/terms-of-service`           | Open an information page over the catalog. Try the simulated subscription in the menu.                                                                              |

## Move between products

Select **High latency** under **Menu → Network lab**. Open **Relay Radio**, then select **Mile Marker Tee** on the bottom strip. The shirt thumbnail pulses while the URL and panel still show the radio. Select another product before the request completes. The indicator moves to the latest selection. Once its details arrive, the URL changes, the camera moves and the panel updates. Use the carousel to retry a failed request.

The strip follows catalog order and wraps at either end. Swipe it on narrow screens. The mobile panel scrolls independently. Reduced motion uses a fixed indicator and skips the camera animation. Back returns to the catalog and Forward restores the latest product.

## Compare network profiles

Visit A, B, A and B again. Each selection sends a product GET even when the product was recently visited. Earlier requests may finish after the selection changes. Only the selected product can update the panel. **Reload this document** triggers a fresh SSR request with the current profile.

| Profile             | Added delay | Transfer                                |
| ------------------- | ----------: | --------------------------------------- |
| Real network        |        0 ms | Actual network                          |
| Fast                |       35 ms | Normal                                  |
| High latency        |    1,200 ms | Normal                                  |
| Limited bandwidth   |      300 ms | 512-byte chunks at 4 KiB/s per response |
| Service unavailable |      100 ms | HTTP 503                                |

The profile lives in a session cookie. **Apply to product images too** extends it to subsequent image requests. Documents, application code and the lab controls stay available so you can restore service.

The server cache lasts one SSR request. A browser can reuse the complete catalog for 30 seconds. It can draw a collection, category or search from those summaries while waiting for confirmation. Filtered responses, product details and carts use `private, no-store`. In DevTools, filter by API domain and compare the artificial delay in `Server-Timing` with the full request duration.

| Request                                    | Purpose                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| `GET /api/catalog`                         | Summaries and facets. Supports `collection`, `category`, `min`, `max` and `q`. |
| `GET /api/products/:slug`                  | Product images, options, prices and inventory.                                 |
| `GET /api/cart`                            | The current session's cart.                                                    |
| `POST /api/cart` and `PATCH /api/cart`     | Add a line or set its quantity. A PATCH with quantity zero removes it.         |
| `GET /api/network` and `POST /api/network` | Inspect or change the profile, including during simulated failures.            |
| `POST /api/newsletter`                     | Validate an address and simulate signup.                                       |

## Reference

[Shopify Supply](https://shopify.supply/) inspired the shared catalog URL, cart overlay and variant history behavior. Switchyard has its own brand, catalog and visual design. Adeptus renders the view from JSON responses.

## Verify

```sh
npm exec -- playwright install chromium webkit
npm run build
SUPPLY_PRODUCTION=1 npm test
SUPPLY_PRODUCTION=1 ENGINE=webkit node --test test/store.test.mjs test/product-navigation.test.mjs
```

Local tests start an isolated server on an available port and cover SSR, hydration, latency, history, filters, gestures and cart isolation. To check your deployed Workers, set `SUPPLY_STOREFRONT_ORIGIN` and `SUPPLY_API_ORIGIN` and run `npm run test:live`. The live test navigates from the carousel and adds a product without JavaScript.
