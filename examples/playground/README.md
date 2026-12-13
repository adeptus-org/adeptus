# Playground

Explore how `@adeptus/core` handles navigation, form actions, caching and session changes in a project catalog. The client and server share the same routes and views. A local API simulates slow requests and failures.

Run `npm ci` at the workspace root to install dependencies and build the framework. Run the following commands from `examples/playground`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start Vite+ and the local API. |
| `npm run dev:ssr` | Render the first screen on Node and hydrate it in the browser. The default port is 5174. |
| `npm run build` | Build the client and SSR entry in `dist`. |
| `npm test` | Check the routes, API contracts and form behavior. |
| `npm run e2e` | Run browser and SSR checks in Chromium and WebKit with Playwright. |

With the SSR server running, open [Atlas](http://localhost:5174/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d). Type a draft and switch to **Edit title**. The draft stays in the shared layout. Rename the project and return to **All projects** to see the updated catalog.

To test session isolation, check **Hold Alice’s inbox response**, open **Inbox** and switch to Bob. Release Alice’s response and check that only Bob’s messages appear.

## Cloudflare Worker

The `adeptus-playground` Worker renders pages on the server and gives each browser a persistent copy of the catalog. Edit Atlas and reload the page to check that the change survives.

To deploy your own copy, choose a unique Worker name in [cloud/cloudflare.config.ts](cloud/cloudflare.config.ts). Run `npm run deploy` from `examples/playground` with the Cloudflare CLI authenticated.
