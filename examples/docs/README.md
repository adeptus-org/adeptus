# Adeptus documentation site

This site is an application built with the local `@adeptus/core` package. Each guide has a shareable URL and an HTML document that can be read before the browser starts JavaScript.

## Run locally

Use the Node version in `.node-version`. Run these commands from the repository root.

```sh
npm ci
npm run dev:docs
```

Open [the introduction](http://localhost:5178/docs) or jump to [the quick start](http://localhost:5178/docs/quick-start).

## Build the static site

```sh
npm run build:docs
npm run qa:docs
npm run preview:docs
```

Open [the production preview](http://localhost:4178/). The build calls `ServerRouter.handler` for each page and writes the rendered documents, browser bundle and assets to `examples/docs/dist/`. A static host can serve that directory at the site root. Serve directory indexes for article URLs and use `404.html` for missing pages.

The development server and static build run [downloads.mjs](downloads.mjs). It packs the three installed public libraries for readers who install without the npm registry. The downloads in `public/downloads` are generated. Rebuild the libraries with `npm run build:framework` and restart the server to refresh them. When changing versions, update the article download links too.

Quick start shows the files of the `app` template of [create-adeptus](../../packages/create-adeptus/templates/) through Vite's raw imports, so the guide and the generator cannot drift apart. `npm run qa:starters` builds and exercises the generated projects.

`npm run qa:docs` runs the static build in an isolated preview server. It checks links, anchors, downloads, keyboard search, history, 404s and narrow and wide viewports with and without JavaScript, in Chromium and WebKit.

The [Alchemy stack](../infra/README.md) publishes the built directory as a static site with a custom 404 page.

## Edit the guides

The [article index](src/articles.ts) assembles the [introduction](src/welcome.ts), [quick start and concepts](src/introduction.ts), [directory structure](src/structure.ts), [request lifecycle](src/lifecycle.ts), [services and layers](src/services.ts), [routing](src/routing.ts), [UI and DevTools](src/interfaces.ts), [production](src/production.ts), [examples](src/examples.ts) and the API reference. Quick start reads the actual starter files using Vite’s raw imports. Each article has a slug, title, summary, navigation group and sections. Set `subsection: true` to nest a heading under the previous section in the article and its table of contents. Keep section IDs stable because readers can link directly to them. The sidebar, on-page contents, search results, adjacent-page links and build path list read from this collection.

The [route tree](src/paths.ts) assigns addresses and loads articles by slug. The [web app](src/app.ts) connects those routes to [page templates](src/view.ts). The [server entry](src/entry.server.ts) renders the same app that the [browser entry](src/entry.client.ts) hydrates.
