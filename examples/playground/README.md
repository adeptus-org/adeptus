# Playground

Live demo: [the project catalog on Cloudflare](https://adeptusexamples-playground-demo-dnjudnfpuspaa66d.yo-617.workers.dev/).

Explore how `@adeptus/core` handles navigation, form actions, caching and session changes in a project catalog. The client and server share the same routes and views. A local API simulates slow requests and failures.

Playground declares its routes with `Route.define`, `Route.tree` and `Router.Service`, and its views with `WebRouter.define`, on purpose: tests, the server and the views import the route contract without the templates. For a new app, start with `Page.define` and `App.define` as in [Tasks](../tasks) or [Market](../market).

Run `npm ci` at the workspace root to install dependencies and build the framework. Run the following commands from `examples/playground`.

| Command           | What it does                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------- |
| `npm run dev`     | Start Vite+ and the local API.                                                           |
| `npm run dev:ssr` | Render the first screen on Node and hydrate it in the browser. The default port is 5174. |
| `npm run build`   | Build the client and SSR entry in `dist`.                                                |
| `npm start`       | Serve the built app with an in-memory catalog on Node.                                   |
| `npm test`        | Check the routes, API contracts and form behavior.                                       |
| `npm run e2e`     | Run browser and SSR checks in Chromium and WebKit with Playwright.                       |

With the SSR server running, open [Atlas](http://localhost:5174/projects/e5696d41-50d9-4ee1-8dfe-44c16eca044d). Type a draft and switch to **Edit title**. The draft stays in the shared layout. Rename the project and return to **All projects** to see the updated catalog.

To test session isolation, check **Hold Alice’s inbox response**, open **Inbox** and switch to Bob. Release Alice’s response and check that only Bob’s messages appear.

## Follow a rename

Run `npm run dev:ssr` on localhost and open **Edit title**. Save a title and select the server action in the DevTools timeline. The service timer wraps the catalog write. The failure switch still exercises the client API adapter. The production Worker omits the DevTools journal and timing header.

Vite discovers [the writer](src/app/projects/edit.actions.server.ts) during development and build. This optimistic route has a custom client callback, so the writer names the shared form contract explicitly. The [server entry](src/entry.server.ts) imports the generated action list. Run `npm run typecheck` to sync it before checking types.

## Cloudflare Worker

Use the [Alchemy stack](../infra/README.md) to deploy a separate catalog per visitor.

The `adeptus-playground` Worker renders pages on the server and gives each browser a persistent copy of the catalog. Edit Atlas and reload the page to check that the change survives.

To deploy your own copy, choose a unique Worker name in [cloudflare.config.ts](cloudflare.config.ts). Run `npm run deploy` from `examples/playground` with the Cloudflare CLI authenticated.

To deploy from a package tarball, run `npm run deploy:demo -- playground ./path/to/adeptus-core-0.1.3.tgz` at the workspace root. This installs the tarball in an isolated project, builds the client and Worker with Vite+ and deploys the Worker and assets together.
