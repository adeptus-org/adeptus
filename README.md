# Adeptus

[![CI](https://github.com/adeptus-org/adeptus/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/adeptus-org/adeptus/actions/workflows/check.yml)
[![npm](https://img.shields.io/npm/v/%40adeptus%2Fcore.svg)](https://www.npmjs.com/package/@adeptus/core)
[![MIT license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Adeptus is a full-stack TypeScript framework for building websites and web apps with [Effect](https://effect.website/) and [Vite](https://vite.dev/).

Define each page once: its URL, typed data loader, and HTML view. On a direct visit, the server renders HTML immediately. On subsequent clicks, Adeptus keeps the current page interactive until the next one is ready, then updates the URL and view together.

[Documentation](https://adeptus.run) · [Quick start](#quick-start) · [Core guide](packages/adeptus/README.md) · [Packages](#packages) · [Examples](#examples) · [Contributing](CONTRIBUTING.md)

## Why Adeptus

- **Typed end to end.** Route params, links (`page.href`), loaders, queries, and actions are type-checked from the same page definition.
- **Explicit server-to-browser boundary.** A query or SSR loader declares which data and errors can reach the browser during hydration.
- **Static, SSR, streaming, or SPA.** Built on Web Standards, so the same app targets zero-JS static sites, Node.js, Cloudflare Workers, or any Fetch runtime (such as Bun or Deno) with one Vite plugin.
- **No UI framework required.** Ships its own template renderer and optional headless controls (`@adeptus/ui`) instead of React. The browser runs Effect and the router: a starter app's client is about 150 KB of gzipped JavaScript.
- **Testable without a browser.** `Testing.router` and `Testing.server` from `@adeptus/core/testing` run an app's router and server in memory, on Effect's `TestClock`.
- **Built-in observability.** Trace requests, caching, and navigation transitions across server and browser with `@adeptus/devtools`.

## Quick start

Scaffold a new project:

```sh
npm create adeptus@latest my-app -- --template app
cd my-app
npm install
npm run dev
```

> Requires Node.js 22.18+, 24.11+ or 26.15.1+ with npm (the `cloudflare` template requires 22.23+, 24.22+ or 26.15.1+). For other Fetch runtimes (such as Bun or Deno), see the [`fetch` adapter](packages/adeptus/README.md#one-vite-plugin).

Open the URL printed by Vite and click **Calima**. Reload the page with JavaScript disabled. You still get **Notes for Calima** and a working **All trails** link.

Open `src/app.ts` in your new project to start editing. The starter already wires up the Vite plugin, browser entry, and server entry.

## Your first page

Replace `src/app.ts` with this minimal two-page app:

```ts
import { Effect, Match, Schema } from "effect"
import { App, Page } from "@adeptus/core/web"

const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  load: { success: Schema.String, run: ({ params }) => Effect.succeed("Notes for " + params.name) },
  ssr: true,
  head: (page) =>
    Match.valueTags(page, {
      Ready: ({ data }) => ({ title: data }),
      Failed: () => ({}),
    }),
  view: (page, { el }) => el("article", {}, el("h1", {}, page.data), el("a", { href: "/" }, "All trails")),
})

const home = Page.define({
  path: "/",
  view: (page, { el }) => el("a", { href: page.href(trail, { name: "Calima" }) }, "Calima"),
})

export const app = App.define({ pages: [home, trail] })
```

What this gives you out of the box:

- **Type-safe links:** Change `"Calima"` to `"Dapa"` and TypeScript validates the params passed to `page.href`.
- **Page titles:** One `head` callback handles `Ready` with `data` and `Failed` with `error` (`LoadError<E>`). Both share `params`, `search`, `url`, `href` and `under`. Return `{}` on failure to keep the generic failure title, or use `head: () => ({ title: "Trails" })` for the same title in both states.
- **Safe hydration:** `load.success` describes the public result. For a fallible SSR loader, `load.error` describes its public failures.
- **Per-request server services:** Keep databases, tokens, and write operations in server layers (see the [server guide](packages/adeptus/README.md#add-server-services-when-a-page-needs-them)).

## Choose a template

Pass a template name to `--template`, or run `npm create adeptus@latest` to pick interactively:

| Template     | What you get                                          | After `npm run build`                          |
| ------------ | ----------------------------------------------------- | ---------------------------------------------- |
| `app`        | Server-rendered pages with client-side navigation     | Run `npm start` on Node.js                     |
| `static`     | Pre-rendered HTML and CSS, zero JavaScript by default | Serve `dist/` on any static host               |
| `spa`        | Browser-only application                              | Serve `dist/` with an `index.html` fallback    |
| `cloudflare` | Cloudflare Worker with static assets                  | Check the Worker name and run `npm run deploy` |

Every template includes `npm run typecheck`, `npm test` and `npm run preview`. Its tests use `@adeptus/core/testing` with `it.effect` from `@effect/vitest`: `src/app.test.ts` navigates the app in memory, and every template but `spa` adds `src/server.test.ts` for what the server answers. Already using Vite? [Add Adeptus to an existing project](packages/adeptus/README.md#one-vite-plugin).

## Work with coding agents

Each package ships a guide matching the installed version in `node_modules/@adeptus/*/AGENTS.md`. `@adeptus/core` and `@adeptus/ui` also ship [Agent Skills](https://agentskills.io) in `node_modules/@adeptus/*/skills/`:

| Skill                  | Use it when                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `adeptus-core`         | Adding pages, routes, queries, links, navigation policy or components                             |
| `adeptus-routing`      | Choosing URL state, layouts, links and navigation behavior                                        |
| `adeptus-data`         | Planning reads, cache reuse, refresh and invalidation                                             |
| `adeptus-interactions` | Sharing UI state and managing browser widgets                                                     |
| `adeptus-fullstack`    | Adding server rendering, server services, form actions or HTTP queries                            |
| `adeptus-verify`       | Testing an app with `@adeptus/core/testing`, or inspecting a running app through the DevTools MCP |
| `adeptus-ui`           | Composing `@adeptus/ui` controls                                                                  |

Projects created with `create-adeptus` include an `AGENTS.md` that points to them, a `CLAUDE.md` that imports it, and, for the `app` and `spa` templates, a `.mcp.json` that registers the DevTools MCP endpoint of `npm run dev`. The starter links installed Adeptus skills into `.agents/skills/` and `.claude/skills/` during npm prepare. In existing projects or after skipping install scripts, run `npx adeptus init` once from the project root. To install them from this repository instead, run `npx skills add adeptus-org/adeptus`.

## Packages

| Package                                          | Description                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [`@adeptus/core`](packages/adeptus)              | Core router, typed pages, SSR, streaming, caching, template renderer, and Vite plugin.   |
| [`@adeptus/ui`](packages/adeptus-ui)             | Headless, accessible UI controls built for Adeptus templates.                            |
| [`@adeptus/devtools`](packages/adeptus-devtools) | Development panel for inspecting navigation, data loading, and server-to-browser traces. |
| [`create-adeptus`](packages/create-adeptus)      | CLI scaffolder for new Adeptus projects.                                                 |

## Examples

| Example                           | What it demonstrates                                                                                                                           | Declared with                         | Live demo                                       |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------- |
| [Tasks](examples/tasks)           | Sign-in with a signed session cookie, create, edit and delete forms that name each refused field, optimistic changes, and a single-page build. | `Page.define`                         | Local only                                      |
| [Market](examples/market)         | Stream live trades into a page after the initial HTML arrives, and refresh a quote with or without JavaScript.                                 | `Page.define`                         | [Open](https://market.adeptus.run/public-demo/) |
| [Supply](examples/supply)         | End-to-end storefront request from the browser to a Cloudflare API.                                                                            | `Page.define`                         | [Open](https://supply.adeptus.run/)             |
| [Playground](examples/playground) | Edit a project and preserve draft state while navigating between pages.                                                                        | `Route.define` and `WebRouter.define` | [Open](https://playground.adeptus.run/)         |
| [Orbit](examples/orbit)           | Caching policies, streaming, and interactive controls.                                                                                         | `Route.define` and `WebRouter.define` | Local only                                      |
| [Weather](examples/weather)       | Full-stack request tracing across server and browser with DevTools.                                                                            | `Route.define` and `WebRouter.define` | Local only                                      |

Start with the `Page.define` examples. The others declare their routes apart from their views, the lower-level style described in [Define a route and its page separately](packages/adeptus/README.md#define-a-route-and-its-page-separately). Each example's README explains how to run it locally. [examples/infra](examples/infra) deploys Market, Supply, Playground and the documentation site to Cloudflare; the live demos above run that stack.

## Documentation site

The guides and the API reference at [adeptus.run](https://adeptus.run) are built from [website](website), itself an Adeptus app: every guide is a pre-rendered page, with [llms.txt](https://adeptus.run/llms.txt) for agents. Its README explains how to run it locally.

## Status

Adeptus is pre-1.0: minor releases can change public APIs, and patch releases only fix or add. The [changelog](CHANGELOG.md) lists every change, the known issues of each release and the full versioning policy.

## Contributing

Found a bug or a confusing step in the docs? [Open an issue](https://github.com/adeptus-org/adeptus/issues/new) with what you tried and what you expected. See [CONTRIBUTING.md](CONTRIBUTING.md) to run the examples and test suite locally.

[MIT](LICENSE) © 2026 Felipe Janer
