# Tasks

Tasks is a small to-do app built with `Page.define`, `App.layout` and `App.define`. It shows what a typical signed-in app needs:

- **Sign-in with a signed session.** `signedCookieSession` keeps the account in an HMAC-signed, `HttpOnly` cookie. A guard on the `/tasks` layout sends visitors to `/login`, and each account sees only its own tasks.
- **A full create, edit and delete cycle.** Every form works without JavaScript. A refused field gets its message next to it, with `aria-invalid` and `aria-describedby`, in the browser and on the server's 422 page.
- **Optimistic updates.** Adding, completing and deleting a task on the list shows at once and is withdrawn if the server refuses it.
- **A production single-page build** of the same list that keeps its tasks in `localStorage`.

Sign in as `ada` with the password `lovelace-1815`, or as `grace` with `hopper-1906`. Each server entry starts with the demo accounts and seed tasks. A Vite server reload can reset the tasks without restarting the process.

## Run locally

Install the workspace dependencies and build the framework from the repository root (`npm install`). Then, in this directory:

```sh
npm run dev
```

Open the URL Vite prints. The development server signs cookies with a fixed development key. A production build refuses to start a session without `SESSION_SECRET`:

```sh
npm run build
SESSION_SECRET="$(openssl rand -base64 48)" npm start
```

| Command               | What it does                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run dev`         | Serve the app with server rendering and hot reload.                                                  |
| `npm run build`       | Build the Node server in `dist/` and the single-page app in `spa/dist/`.                             |
| `npm start`           | Run the built server on port 3000 or `PORT`. Set `SESSION_SECRET` (32 characters or more).           |
| `npm run dev:spa`     | Serve the single-page app.                                                                           |
| `npm run preview:spa` | Preview the built single-page app.                                                                   |
| `npm run typecheck`   | Generate the server entries with `adeptus sync`, then type-check the app, its server code and tests. |
| `npm test`            | Run the server and navigation tests.                                                                 |

## Where things are

| File                            | What it holds                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`                    | The pages, the `/tasks` layout with its guard, and the browser's session.                                                           |
| `src/tasks.ts`                  | The task schema and the form contracts the browser and the server share, with a message for each refused value.                     |
| `src/queries.ts`                | The two reads and their endpoints, which the browser uses after the first document.                                                 |
| `src/viewer.ts`                 | Who is signed in, as the server and the browser each know it.                                                                       |
| `src/app.server.ts`             | `appLayer` (store, accounts, signing key) once per entry and `services` (session and reads) per request.                            |
| `src/store.server.ts`           | The in-memory task store, the demo accounts and the session secret.                                                                 |
| `src/tasks.actions.server.ts`   | The writes. Optimistic list actions are bound one by one with `ServerActions.bind`; the detail page's with `ServerActions.forPage`. |
| `src/session.actions.server.ts` | Sign-in and sign-out, which set cookies through `SignedSession` and `ResponseHeaders`.                                              |
| `spa/`                          | The single-page build.                                                                                                              |

### Sessions

Signing in sets two cookies. `tasks_session` is signed and `HttpOnly`: the server trusts only this one, to render pages, answer the query endpoints (`authorizeQuery` refuses a visitor with 403) and accept form actions. `tasks_user` is readable by the page and names the account to the browser, so the router keeps each account's data apart in the same tab and draws the current page again after a sign-in or sign-out. Changing it by hand shows nothing: every read still goes through the signed cookie.

### Replace the store

`TaskStore` is an Effect service whose operations always name the owner. `TaskStore.memory` keeps tasks in memory for one server entry. To keep them in a database, write a Layer with the same interface over D1, SQLite or Postgres and put it in `appLayer` instead. Pages and actions do not change. Do the same for `Accounts`, and compare password hashes (scrypt or Argon2) instead of the demo's stored passwords.

## The single-page build

`spa/src/app.ts` reuses the task schema and the input schemas of the server's forms, but its actions write to `localStorage` through Effect's `KeyValueStore` in the browser. `vp build spa` writes `spa/dist/index.html` and its hashed assets. Serve that folder from any static host and answer every navigation with `index.html`, so that a direct visit opens the app:

- Cloudflare Workers static assets: `assets: { directory: "./spa/dist", notFoundHandling: "single-page-application" }`.
- Netlify: a `_redirects` file with `/* /index.html 200`.
- nginx: `try_files $uri /index.html;`.

Cache `assets/` for a year and `index.html` with `no-cache`.

## Deploy to Cloudflare

The server app also builds as a Worker with the Cloudflare CLI. Review the Worker name in `cloudflare.config.ts` and the account selected in `cf` first. The in-memory store keeps tasks per Worker isolate, so replace it with a D1 Layer before relying on a deployment.

```sh
npm run deploy
npx cf workers secrets update SESSION_SECRET --worker adeptus-tasks --text "$(openssl rand -base64 48)"
```

`deploy` builds with `vp build --mode cloudflare` and runs `cf deploy --prebuilt`. The Worker answers 500 until the secret exists. `nodejs_compat` exposes the secret as `process.env.SESSION_SECRET`, which `Config.Redacted("SESSION_SECRET")` reads.
