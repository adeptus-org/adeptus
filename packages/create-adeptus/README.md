# create-adeptus

Create an Adeptus project with Node.js and npm. The `app`, `static` and `spa` templates support Node.js `^22.18.0 || ^24.11.0 || >=26.15.1`. The `cloudflare` template requires `^22.23.0 || ^24.22.0 || ^26.15.1`. Odd-numbered Node releases such as 25 are outside these ranges, so npm reports `EBADENGINE`. With nvm, run `nvm install 24`.

```sh
npm create adeptus@0.11.0 my-app -- --template app
cd my-app
npm install
npm run dev
```

The npm package is `create-adeptus`. The equivalent direct command is `npx create-adeptus@latest my-app --template app`. Use a new or empty directory. Omit `--template` to choose interactively. The generated README describes the selected template. Start with `src/app.ts`, then visit `/trails/Calima` to check the result.

| Template     | Build output                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `app`        | SSR and browser navigation. Run `npm start` after building.                                                  |
| `static`     | A home page, one page per trail and a 404 page in `dist`. JavaScript is optional.                            |
| `spa`        | A browser app in `dist`. Point the host's navigation fallback at `index.html`.                               |
| `cloudflare` | A Worker and static assets. Check the Worker name in `cloudflare.config.ts` before running `npm run deploy`. |

Each template includes `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run preview`. Lint checks the framework's practices with `@adeptus/core/lint`. In the `app`, `spa` and `cloudflare` templates it also refuses raw controls and DOM driven by hand in favor of `@adeptus/ui`. For an offline copy of the framework, pass `--core /path/to/adeptus-core-0.11.0.tgz` with `adeptus-ui-0.11.0.tgz` and `adeptus-devtools-0.11.0.tgz` in the same folder. The generator copies the archives into the project. Installing the remaining dependencies requires access to npm or a populated npm cache.

## Work with coding agents

Every project includes an `AGENTS.md` and a `CLAUDE.md` that imports it. They list the commands and point agents to the guide and skills shipped in `node_modules/@adeptus/core`. The generated project runs `adeptus init --optional` during npm prepare to link the installed Adeptus skills into `.agents/skills/` and `.claude/skills/`. If install scripts were disabled or linking failed, run `npx adeptus init` once in the project.

The `app`, `spa` and `cloudflare` templates install `@adeptus/ui` in `dependencies` and `@adeptus/devtools` in `devDependencies`. They enable `adeptus({ devtools: true })`. `npm run dev` then serves the DevTools panel and an MCP endpoint at `/__adeptus/mcp`, registered in `.mcp.json` for the default port 5173. Production builds leave both out.

## Add server actions

In an `app` or `cloudflare` project, put each form contract in the page's `actions` object. Export `ServerActions.forPage(page, handlers)` as the default from a file such as `src/profile.actions.server.ts`. Vite discovers these files under `src/`. In `src/app.server.ts`, export `appLayer` for services built once per server entry (a database pool, an HTTP client), and `services`, a Layer or a function of the `Request` returning one, for services built for each request over them.

Run `npm run typecheck` before deploying. It regenerates the server imports and checks the services required by your handlers. Keep `src/.adeptus/` out of version control. A custom `src/entry.server.ts` takes precedence and can import `{ actions }` from `"./.adeptus/actions.server"`.

## Add a static page

Create a project with `--template static`. In `src/app.ts`, add `"La Cumbre"` to the `trails` array and run `npm run build`. The home page links to `/trails/La%20Cumbre`, and the build writes `dist/trails/La Cumbre/index.html`.

The home page and the exported `pagePaths` use the same data. The router encodes each trail name when it builds the URL.

```ts
export const pagePaths = [app.href(home), ...trails.map((name) => app.href(trail, { name }))]
```

Deploy `dist/` to a static host that serves directory indexes and uses `404.html` for missing pages. By default the pages work without JavaScript. For client-side navigation, set `adeptus({ output: "static", hydrate: true })` in `vite.config.ts` and rebuild.
