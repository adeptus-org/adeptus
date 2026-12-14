# create-adeptus

Create an Adeptus project with Node.js 24.22.0 and npm. The supported Node range is `^24.22.0 || ^26.12.0`. If npm reports `EBADENGINE` on Node 25, switch to a supported version before installing. With nvm, run `nvm install 24.22.0`.

```sh
npm create adeptus@0.1.3 my-app -- --template app
cd my-app
npm install
npm run dev
```

The npm package is `create-adeptus`. The equivalent direct command is `npx create-adeptus@latest my-app --template app`. Use a new or empty directory. Omit `--template` to choose interactively. The generated README describes the selected template. Start with `src/app.ts`, then visit `/trails/Calima` to check the result.

| Template | Build output |
| --- | --- |
| `app` | SSR and browser navigation. Run `npm start` after building. |
| `static` | A home page, one page per trail and a 404 page in `dist`. JavaScript is optional. |
| `spa` | A browser app in `dist`. Point the host's navigation fallback at `index.html`. |
| `cloudflare` | A Worker and static assets. Check the Worker name in `cloudflare.config.ts` before running `npm run deploy`. |

Each template includes `npm run typecheck`, `npm run build` and `npm run preview`. For an offline copy of the framework, pass `--core /path/to/adeptus-core-0.1.3.tgz`. The generator copies the archive into the project. Installing the remaining dependencies requires access to npm or a populated npm cache.

## Add server actions

In an `app` or `cloudflare` project, put each form contract in the page's `actions` object. Export `ServerActions.forPage(page, handlers)` as the default from a file such as `src/profile.actions.server.ts`. Vite discovers these files under `src/`. In `src/app.server.ts`, export `appLayer` for services built once for the server and released on shutdown (a database pool, an HTTP client), and `services`, a Layer or a function of the `Request` returning one, for services built for each request over them.

Run `npm run typecheck` before deploying. It regenerates the server imports and checks the services required by your handlers. Keep `src/.adeptus/` out of version control. A custom `src/entry.server.ts` takes precedence and can import `{ actions }` from `"./.adeptus/actions.server"`.

## Add a static page

Create a project with `--template static`. In `src/app.ts`, add `"La Cumbre"` to the `trails` array and run `npm run build`. The home page links to `/trails/La%20Cumbre`, and the build writes `dist/trails/La Cumbre/index.html`.

The home page and the exported `pagePaths` use the same data. The router encodes each trail name when it builds the URL.

```ts
export const pagePaths = [app.href(home), ...trails.map(name => app.href(trail, { name }))]
```

Deploy `dist/` to a static host that serves directory indexes and uses `404.html` for missing pages. By default the pages work without JavaScript. For client-side navigation, set `adeptus({ output: "static", hydrate: true })` in `vite.config.ts` and rebuild.
