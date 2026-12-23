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

Open [the production preview](http://localhost:4178/). The build calls `ServerRouter.handler` for each page and writes the rendered documents, browser bundle and assets to `website/dist/`. A static host can serve that directory at the site root. Serve directory indexes for article URLs and use `404.html` for missing pages.

The development server and static build run [downloads.mjs](downloads.mjs). It packs the three installed public libraries for readers who install without the npm registry. The downloads in `public/downloads` are generated. Rebuild the libraries with `npm run build:framework` and restart the server to refresh them. The site's version label and archive URLs follow the installed `@adeptus/core` version.

Quick start shows the files of the `app` template of [create-adeptus](../packages/create-adeptus/templates/) through Vite's raw imports, so the guide and the generator cannot drift apart. `npm run qa:starters` builds and exercises the generated projects.

`npm run qa:docs` runs the static build in an isolated preview server. It checks links, anchors, downloads, the install command, keyboard search, history, 404s and narrow and wide viewports with and without JavaScript, in Chromium and WebKit. It also checks the sitemap, canonical URLs and social cards, including after navigation.

## Release deployment

The [Alchemy stack](../examples/infra/README.md) provisions the `Docs` Worker and its domains. After npm publication the [release workflow](../.github/workflows/publish.yml) deploys the tested `release-docs` artifact to that Worker without running the rest of the stack. A rerun must match npm's `latest` version. The final check compares the live version, `llms.txt` and three downloadable archives with the release.

Restrict the GitHub `docs` environment to release tags (`v*`). Set its variables `CLOUDFLARE_ACCOUNT_ID` and `DOCS_WORKER` to the account ID and existing Worker name for `adeptus.run` (the `demo` stage's `Docs` resource). Set its `CLOUDFLARE_API_TOKEN` secret to a deployment token scoped to that Worker. Do not upload Alchemy state or personal credentials. Without `DOCS_WORKER`, local `npm run deploy` still targets the separate `adeptus-docs` Worker.

## Edit the guides

The [article index](src/articles.ts) assembles the [introduction](src/welcome.ts), [quick start and concepts](src/introduction.ts), [directory structure](src/structure.ts), [request lifecycle](src/lifecycle.ts), [services and layers](src/services.ts), [routing](src/routing.ts), [UI and DevTools](src/interfaces.ts), [production](src/production.ts), [examples](src/examples.ts), the [cross-cutting guides](src/guides.ts) and the map of imports. Quick start reads the actual starter files using Vite’s raw imports. Each article has a slug, title, summary, navigation group and sections. Set `subsection: true` to nest a heading under the previous section in the article and its table of contents. Keep section IDs stable because readers can link directly to them. The sidebar, on-page contents, search results, adjacent-page links and build path list read from this collection.

The browser bundle does not import that collection. [guide-data.ts](guide-data.ts), a Vite plugin, writes it as JSON to `src/generated/guides/` (ignored by Git) whenever Vite starts, and again in development when a guide's module changes: an index of slugs, titles, summaries and groups that every page carries, one file per guide that its page loads in a chunk of its own, and the text search reads, loaded when the reader opens search. The server renders each page with its guide and the browser hydrates from that data, so the first view fetches nothing more. `npm run qa:docs` fails if a guide's sections reach the scripts every page runs.

The [route tree](src/paths.ts) assigns addresses and loads articles by slug. The [web app](src/app.ts) connects those routes to [page templates](src/view.ts). The [server entry](src/entry.server.ts) renders the same app that the [browser entry](src/entry.client.ts) hydrates.

## The API reference

[api-reference.mjs](api-reference.mjs) reads the type declarations of every public entry point in the `exports` of the `@adeptus/core`, `@adeptus/ui` and `@adeptus/devtools` this site installs (`@adeptus/core/internal` is left out) with the TypeScript 7 compiler API and writes one JSON file per module, plus the journal event catalogue, to `src/generated/api/` (ignored by Git). `npm run dev:docs` and `npm run build:docs` run it after the framework is built. The site renders them at `/api` and `/api/<package>/<module>`, each module loaded in a chunk of its own, and `prerender.mjs` writes a Markdown copy next to each page.

`npm run check:api` compiles each distinct public `@example` as a standalone TypeScript file. Include the imports and setup a reader needs. Use `@since` for the first release that exported the symbol. Explain later signature changes in the description and migration guide. `npm run qa:package` checks namespace members in a site built from the archives.

`npm run check:api` fails when a public export lacks a summary, `@since` or `@category` and is not in [the baseline](../scripts/api-docs-baseline.json). The baseline records the gaps that existed when the check was added and may only shrink: after documenting exports, run `node scripts/api-docs.mjs --write-baseline` and commit the smaller file.

## Social preview

The homepage and social card share the copy in `src/hero.ts`. After changing it or the illustration, run `node website/social.mjs` from the repository root with Playwright Chromium installed. Check the 1200 × 630 preview in `website/public/social.jpg` and commit it with the copy. Vite fingerprints the image URL for Open Graph and X.

## Absolute URLs for agents

`prerender.mjs` writes `llms.txt`, `llms-full.txt` and a `.md` copy of every page with absolute URLs. The static build uses the same origin for `sitemap.xml`, `robots.txt`, canonical URLs and social cards. Set `DOCS_ORIGIN` to the public origin when building for deployment (`DOCS_ORIGIN=https://adeptus.run npm run build:docs`); without it the URLs point at the local preview.

## Compile the snippets

`npm run check:docs` type-checks the TypeScript of every guide against the installed packages, as part of `npm run check`. Whole files (`file: "src/app.ts"`) build up a project in reading order; articles that continue a tutorial share a `project`, `startsFrom` names the article a guide restarts from, and `prelude` adds server modules a guide only mentions. Excerpts labelled `src/x.ts · append`, `· replace <name>` or `· before <name>` edit that file; other excerpts compile only with `check: "compile"`, and `check: "skip"` leaves a snippet out.
