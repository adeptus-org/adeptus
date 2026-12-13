# create-adeptus

Create an Adeptus project with Node.js 24.22.0 and npm.

```sh
npm create adeptus@0.1.0 my-app -- --template app
cd my-app
npm install
npm run dev
```

Use a new or empty directory. Omit `--template` to choose interactively. Start with `src/app.ts`, then visit `/trails/Calima` to check the result.

| Template | Build output |
| --- | --- |
| `app` | SSR and browser navigation. Run `npm start` after building. |
| `static` | Five public pages and a custom 404 in `dist`, with no JavaScript. |
| `spa` | A browser app in `dist`. Point the host's navigation fallback at `index.html`. |
| `cloudflare` | A Worker and static assets. Check the Worker name in `cloudflare.config.ts` before running `npm run deploy`. |

Each template includes `npm run typecheck`, `npm run build` and `npm run preview`. For an offline copy of the framework, pass `--core /path/to/adeptus-core-0.1.0.tgz`. The generator copies the archive into the project. Installing the remaining dependencies requires access to npm or a populated npm cache.
