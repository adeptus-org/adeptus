# Effect Router documentation site

This site is an application built with the local `effect-router` package. Each guide has a shareable URL and an HTML document that can be read before the browser starts JavaScript.

## Run locally

Use the Node version in `.node-version`. Run these commands from the repository root.

```sh
npm ci
npm run dev:docs
```

Open [the documentation](http://localhost:5178/) or jump to [the quick start](http://localhost:5178/docs/quick-start).

## Build the static site

```sh
npm run build:docs
npm run preview:docs
```

Open [the production preview](http://localhost:4178/). The build calls `ServerRouter.handler` for each page and writes the rendered documents, browser bundle and assets to `examples/docs/dist/`. A static host can serve that directory at the site root. Serve directory indexes for article URLs and use `404.html` for missing pages.

## Edit the guides

Edit the English articles in [articles.ts](src/articles.ts). Each article has a slug, title, summary, navigation group and sections. Section IDs are part of shareable URLs. The sidebar, on-page contents, search results, adjacent-page links and build path list read from this collection.

The [route tree](src/paths.ts) assigns addresses and loads articles by slug. The [web app](src/app.ts) connects those routes to [page templates](src/view.ts). The [server entry](src/entry.server.ts) renders the same app that the [browser entry](src/entry.client.ts) hydrates.
