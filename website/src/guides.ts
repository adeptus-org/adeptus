import { version } from "./version"
import type { Article } from "./article-model"

/** Guides that cut across the tutorials: signing in, security, hosting, the tools
 * around an app, and what to expect of the framework. */

export const auth: Article = {
  slug: "auth",
  title: "Authentication and sessions",
  summary:
    "Sign readers in with a signed session cookie, guard private pages, tell the browser whose data it holds, and keep forms safe from other sites.",
  group: "Server and HTTP",
  prelude: [
    {
      file: "src/accounts.server.ts",
      code: `import { Boolean as Bool, Effect } from "effect"
export const checkPassword = (email: string, _password: string) =>
  Bool.match(email === "ada@example.com", {
    onTrue: () => Effect.succeed({ id: "ada" }),
    onFalse: () => Effect.fail("Check your e-mail and password"),
  })`,
    },
  ],
  sections: [
    {
      id: "model",
      title: "How the pieces fit",
      body: "Adeptus does not ship a user database or a password check: it gives you the places to put them and keeps three things apart.",
      list: [
        "The **session cookie** contains a signed identity and expiry. The browser sends it on matching requests. Keep passwords out of the cookie.",
        "**Identity** is an opaque, public string such as a user ID (`SessionIdentity`). The router partitions its cache and history snapshots by it, ships it with each server render, and adopts a server render only for the same identity.",
        "**Authorization** happens on the server, where the request is: in guards for documents and form posts, in action handlers, and in `authorize` for query endpoints. A guard in the browser only decides navigation.",
      ],
    },
    {
      id: "session-cookie",
      title: "Keep the session in a signed cookie",
      body: "`signedCookieSession` keeps the identity and its expiry in an HMAC-signed, `HttpOnly`, `SameSite=Lax` cookie, `Secure` over HTTPS. Build it for each request in `services` of `src/app.server.ts`. It provides `SessionIdentity` to the router and `SignedSession` to actions. The secret comes from the server's configuration and must have at least 32 characters, or the request fails with `WeakSessionSecret`. An expired or tampered cookie reads as no one.",
      file: "src/app.server.ts",
      code: `import { Config, Effect, Layer } from "effect"
import { signedCookieSession } from "@adeptus/core/server"

export const services = Layer.unwrap(Effect.gen(function* () {
  const secret = yield* Config.Redacted("SESSION_SECRET")
  return signedCookieSession({ name: "sid", secret, maxAge: "7 days" })
}))`,
    },
    {
      id: "login-page",
      title: "Declare the sign-in forms",
      body: "The sign-in page declares two forms. `Schema.Trim` cleans the e-mail; the password is checked as given. `SignInFields` draws the fields with `Input` and `PasswordInput` from `@adeptus/ui`, whose toggle shows or hides the password, and each submit button is a `Button` that carries its intent through `attrs`. The handlers in the next step decide what each form does.",
      file: "src/app.ts",
      code: `import { Effect, Schema } from "effect"
import { FormAction, Route, Session } from "@adeptus/core"
import { App, Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Input } from "@adeptus/ui/input"
import { PasswordInput } from "@adeptus/ui/password-input"

type Intent = { readonly name: "intent", readonly value: string }

const SignInFields = Page.component(
  {
    name: "SignInFields",
    state: () => ({
      visible: false,
      email: Input.local({ id: "email" }),
      password: PasswordInput.local({ id: "password" }),
      submit: Button.local({ id: "sign-in", type: "submit" }),
    }),
  },
  ({ intent }: { intent: Intent }, _, ui) => {
    const { visible, email, password, submit } = ui.state.value
    return ui.el("div", {},
      email.render({}, () => Input.Root(ui, email, {
        attrs: { name: "email", type: "email", autocomplete: "username", "aria-label": "E-mail" },
      })),
      password.render({
        visible,
        onVisibleChange: (next) => ui.state.update(s => ({ ...s, visible: next })),
      }, () => PasswordInput.Root(ui, password, {},
        PasswordInput.Control(ui, password, {
          attrs: { name: "password", autocomplete: "current-password", "aria-label": "Password" },
        }),
        PasswordInput.Toggle(ui, password, {}, visible ? "Hide" : "Show"))),
      submit.render({}, () => Button.Root(ui, submit, { attrs: intent }, "Sign in")),
    )
  },
)

const SignOut = Page.component(
  { name: "SignOut", state: () => ({ submit: Button.local({ id: "sign-out", type: "submit" }) }) },
  ({ intent }: { intent: Intent }, _, ui) => {
    const { submit } = ui.state.value
    return submit.render({}, () => Button.Root(ui, submit, { attrs: intent }, "Sign out"))
  },
)

export const login = Page.define({
  path: "/login",
  actions: {
    signIn: FormAction.define({
      input: Schema.Struct({
        email: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter your e-mail" })),
        password: Schema.String.check(Schema.isNonEmpty({ message: "Enter your password" })),
      }),
      success: Schema.Boolean,
      error: Schema.String,
    }),
    signOut: FormAction.define({ input: Schema.Struct({}), success: Schema.Boolean, error: Schema.String }),
  },
  view: (page, ui) =>
    ui.el("section", {},
      ui.el("h1", { tabindex: "-1", "data-router-focus": "" }, "Sign in"),
      ui.el("form", { method: "post" }, SignInFields(ui, { intent: page.intent("signIn") })),
      ui.el("form", { method: "post" }, SignOut(ui, { intent: page.intent("signOut") }))),
})

const signedIn = Effect.gen(function* () {
  const session = yield* Session.SessionIdentity
  if ((yield* session.current) === "") return yield* Route.redirect("/login")
})

export const account = Page.define({
  path: "/account",
  guard: () => signedIn,
  view: (_, { el }) => el("h1", { tabindex: "-1", "data-router-focus": "" }, "Your account"),
})

export const app = App.define({ pages: [login, account] })`,
    },
    {
      id: "login-actions",
      subsection: true,
      title: "Sign in and out on the server",
      body: "`SignedSession.signIn(identity)` sets the cookie on the action's response and `signOut` expires it. Put your own password check in a server module. The settings list `email` in `fields`, so a refused native post shows the e-mail again and never echoes the password.",
      file: "src/login.actions.server.ts",
      code: `import { Effect } from "effect"
import { ServerActions, SignedSession } from "@adeptus/core/server"
import { login } from "./app"
import { checkPassword } from "./accounts.server"

export default ServerActions.forPage(login, {
  signIn: ({ input }) => Effect.gen(function* () {
    const user = yield* checkPassword(input.email, input.password)
    yield* Effect.orDie((yield* SignedSession).signIn(user.id))
    return true
  }),
  signOut: () => Effect.gen(function* () {
    yield* Effect.orDie((yield* SignedSession).signOut)
    return true
  }),
}, {
  signIn: { redirect: "/account", fields: ["email"] },
  signOut: { redirect: "/login" },
})`,
    },
    {
      id: "redirect-after-saving",
      subsection: true,
      title: "Redirect after saving",
      body: "The third argument of `ServerActions.forPage` configures each intent. `redirect` is a path, or a function of the decoded success value such as `created => app.href(detail, { id: created.id })`. Only successful writes redirect. The destination must have the same origin: a fixed cross-origin path throws `InvalidDeclaration` when it is bound, and a function's cross-origin result is logged and ignored. A native form gets a `303`. With JavaScript the server sends the result and a `Location` header, and the router replaces the history entry and reads the destination afresh. `nativeRedirect` applies only to native forms, for a page that opens a drawer in place when JavaScript runs. Without `redirect`, a native form returns to its URL and an enhanced one revalidates the current screen.",
    },
    {
      id: "guard-pages",
      title: "Guard private pages",
      body: "The `account` page above has a guard that reads `SessionIdentity`, which both sides have: on the server it comes from the cookie, in the browser from the identity the page was rendered for. A guard runs before the route's services and loaders, for documents, client navigations and form posts to the page. Redirect to the sign-in page when no one is signed in. Keep the real permission checks on the server, in the queries and handlers that read and write the data, because a guard cannot protect a query endpoint: endpoints have no route.",
    },
    {
      id: "browser-identity",
      title: "Tell the browser whose data it holds",
      body: "The server ships the identity with each render, and the browser adopts that render only when its own session has the same identity. Give the generated browser entry the identity the server rendered: put it in a `PublicConfig.Service`, encode it per request from `options.config` in `src/app.server.ts`, and build the browser's session from it with `client.session` in `src/app.ts`. Only the public identity goes into the document.",
      file: "src/identity.ts",
      code: `import { Effect, Layer, Schema } from "effect"
import { Session } from "@adeptus/core"
import { PublicConfig } from "@adeptus/core/web"

export class Identity extends PublicConfig.Service<Identity>()("app/Identity", Schema.String) {}

// In src/app.ts: export const client = { session: browserSession }
export const browserSession = Layer.unwrap(Effect.map(PublicConfig.read(Identity), Session.fixed))

// In src/app.server.ts, with the request's identity at hand:
// export const options = { config: (request: Request) => Identity.encode(identityOf(request)) }`,
    },
    {
      id: "identity-changes",
      subsection: true,
      title: "Start fresh when the identity changes",
      body: "When the identity changes, the router moves its store to the new identity: memory emptied, loads under way interrupted, history snapshots of the previous identity dropped, and the current address drawn again. With `Session.fixed`, the browser learns a new identity from the next document. Make sign-in and sign-out end with one: a native form does it by itself, and an enhanced one can load the destination as a document once the action succeeds. Follow `Session.fromRef` instead when your app can update a `SubscriptionRef` with the new public identity, as the [Sessions guide](/docs/sessions#browser-session) shows.",
      file: "src/reload.ts",
      code: `import { Effect } from "effect"
import { Page } from "@adeptus/core/web"
import { login } from "./app"

// Attach with ref: reloadAfterSignIn() on the sign-in form.
export const reloadAfterSignIn = Page.ref<HTMLFormElement>()((_, tools): Effect.Effect<void> =>
  Effect.sync(() =>
    tools.actionState(login, "signIn", (state) => {
      if (state._tag === "Succeeded") location.assign("/account")
    })))`,
    },
    {
      id: "csrf",
      title: "Forms from other sites",
      body: "Every form action checks that the submission comes from the app's own origin, using `Origin`, then `Sec-Fetch-Site`, then `Referer`, before it runs a guard or decodes input. Another origin gets `403`. The session cookie is `SameSite=Lax`, so browsers do not send it with cross-site posts either. Behind a proxy, set `ORIGIN` to the public origin, or every form submitted from the public address is refused. On a loopback listener without `ORIGIN`, `localhost`, `127.0.0.1` and `[::1]` on the same port count as one origin.\n\nQuery endpoints answer only `GET` and `HEAD`, so they change nothing, but they return data: authorize each one with `authorize` on `queryRoute`, or `authorizeQuery` in the server entry options. Its typed failure answers `403` before the arguments are decoded. See [Security](/docs/security).",
    },
    {
      id: "cookies-and-headers",
      subsection: true,
      title: "Set other cookies and headers",
      body: "`ResponseHeaders` from `@adeptus/core/server` is available to actions, guards, query endpoints and the request's Layer: `append(name, value)`, `setCookie(name, value, options)` and `expireCookie(name)`. They go out with the action's `303`, JSON or `422` reply, and with a document once its first screen is drawn. A document that sets a cookie is sent `private, no-store`. Adeptus writes `content-type`, `cache-control`, `location` and `set-cookie` itself, and `append` refuses them with `ReservedHeader`.",
    },
  ],
}

export const security: Article = {
  slug: "security",
  title: "Security",
  summary:
    "What Adeptus does for you at each boundary (templates, forms, server data, headers and development tools) and what stays your responsibility.",
  group: "Server and HTTP",
  sections: [
    {
      id: "templates",
      title: "What templates escape and refuse",
      body: "Views build elements with `ui.el(tag, attributes, ...children)`. There is no API that writes raw HTML.",
      list: [
        "**Text and attribute values** are escaped in server HTML and set as text or attributes in the browser, so a value can never become markup.",
        "**Tag and attribute names** are checked. A name HTML does not have fails the render with `InvalidTemplate` (`UnsupportedTag`, `InvalidAttribute`), and so does an event handler written as an attribute (`onclick`): handlers go in `on: { click }`.",
        "**Script addresses** in attributes the browser follows (`href`, `src`, `action`, `formaction`, `xlink:href`, `data`, `poster` and similar) are written as `about:blank#blocked` when they would run script: `javascript:`, `vbscript:` or a `data:` document. `data:` images, video and audio stay. Other addresses are written as given: check the scheme of user-supplied links yourself (`https:` only, say).",
        "**`style`** is written as given. Build it from values you control.",
      ],
    },
    {
      id: "server-data",
      title: "What reaches the browser",
      body: "Anything a query's success or error schema encodes, and anything in a page's `load.success` or `load.error`, is serialized into the HTML for hydration, even fields the view never draws. Keep those schemas to what the reader may see. `Schema.Redacted` fields keep a branch out of server rendering. A value its schema cannot encode answers `500` and is logged on the server; it is never sent. `PublicConfig` is public by name. Keep secrets, tokens and credentials out of query arguments and session identities: arguments appear in endpoint URLs, and identities in the document.",
    },
    {
      id: "forms",
      title: "Forms and endpoints",
      body: "Form actions check the origin of each submission and answer `403` to another origin (see [Authentication](/docs/auth#csrf)). A submission larger than 1 MiB answers `413` before it is parsed; raise `maxFormBytes` only for the forms that upload. Invalid native posts show only the fields listed in `fields`, so passwords are never echoed. Query endpoints have no route, so no guard protects them: authorize each one with `authorize` or `authorizeQuery`, and check ownership inside the query. Every POST runs the page's guards before decoding input.",
    },
    {
      id: "headers",
      title: "Response headers and script nonces",
      body: "Documents are `private, no-store` unless your `headers` option says otherwise, and always when they set a cookie or read a `no-store` answer. The generated server entry gives each production document a fresh script nonce and sends `Content-Security-Policy: script-src 'nonce-…'`; keep `nonce=\"__ROUTER_NONCE__\"` on your own scripts in a custom `index.html`. A static or SPA build has no server to send that header: configure CSP on your host. Pass a `headers(request, nonce)` callback to add HSTS, framing and referrer policies, and reuse the nonce in a custom policy.",
    },
    {
      id: "errors",
      title: "Error messages",
      body: "A loader's typed error reaches the error view, which decides what to say. The default error screen describes it generically. A defect shows only \"Something went wrong loading this page.\" in production; its cause goes to the server log, and in development to the browser console, the terminal and Vite's overlay. A form action's defect answers `500` without details. Keep exception messages, stack traces and internal identifiers out of the error schemas you hydrate.",
    },
    {
      id: "devtools",
      title: "Development tools",
      body: "DevTools, its bridge and the MCP endpoint exist only on the Vite dev server and are left out of production builds. They answer only loopback requests from the dev server's own pages, even with `vite --host`, unless you set `devtools: { remoteBridge: true }`. They can read application state and drive tabs, so use test data. `includeJournal` on a server handler sends server timing, routes and outcomes to the browser's DevTools: keep it to development. A headless token is a server-only secret: never put it in a `VITE_` variable.",
    },
    {
      id: "report",
      title: "Report a vulnerability",
      body: "Report security issues privately as described in the repository's [security policy](https://github.com/adeptus-org/adeptus/blob/main/SECURITY.md), not in a public issue.",
    },
  ],
}

export const deployTargets: Article = {
  slug: "deploy-targets",
  title: "Deployment targets",
  summary:
    "Run the built app on Node behind a proxy, in a container, on Cloudflare Workers, on another Fetch runtime, or on a static host.",
  group: "Development",
  sections: [
    {
      id: "choose",
      title: "Choose a target",
      table: {
        headers: ["Target", "Vite config and output"],
        rows: [
          [
            "Node.js",
            "`adeptus()`. `dist/server/start.mjs` serves documents, endpoints, actions and `dist/client`. See [Node behind a proxy](/docs/deploy-targets#node).",
          ],
          [
            "Cloudflare Workers",
            '`adeptus({ adapter: "cloudflare" })` with the Cloudflare plugin. The `cloudflare` template is set up. See [Cloudflare](/docs/deploy-targets#cloudflare).',
          ],
          [
            "Bun, Deno or another Fetch runtime",
            '`adeptus({ adapter: "fetch" })`. `dist/server/fetch.mjs` exports `fetch(request)`. See [Fetch runtimes](/docs/deploy-targets#fetch).',
          ],
          [
            "Static host",
            '`adeptus({ output: "static" })`. Every page is an HTML file in `dist/`. See [static hosts](/docs/deployment#static-hosts).',
          ],
          [
            "SPA host",
            '`adeptus({ output: "spa" })`. One `index.html` and a navigation fallback. See [browser-only builds](/docs/deployment#spa).',
          ],
        ],
      },
      body: "Server output (`app` and `cloudflare` templates) is needed for server rendering per request, form actions, query endpoints, sessions and script nonces. Static and SPA builds need none of them.",
    },
    {
      id: "node",
      title: "Node behind a proxy",
      body: "`npm start` runs `node dist/server/start.mjs`. Ship `dist/`, `package.json` and the installed production dependencies (`@adeptus/core`, `effect` and your own). The server listens on `HOST` and `PORT` (`127.0.0.1:3000` by default) and prints the URL it answers for.\n\nSet `ORIGIN` to the public origin behind a proxy: redirects use it and form actions refuse submissions from any other origin. On `SIGTERM` the server stops accepting connections, waits up to 10 seconds for open responses, then cuts them and releases the app's services. It serves `dist/client/assets/` with a one-year immutable cache and other public files with `no-cache` and an `ETag`. It does not compress: let the proxy or CDN do it. Make the proxy stream responses without buffering, or streamed resources arrive only at the end.",
      file: "Terminal",
      code: `HOST=0.0.0.0 PORT=8080 ORIGIN=https://trails.example.com node dist/server/start.mjs`,
    },
    {
      id: "docker",
      subsection: true,
      title: "Run it in a container",
      body: "Build in one stage and copy the output and production dependencies into the next. Listen on all interfaces inside the container and set `ORIGIN` to the address readers use.",
      file: "Dockerfile",
      code: `FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 3000
CMD ["node", "dist/server/start.mjs"]`,
    },
    {
      id: "cloudflare",
      title: "Cloudflare Workers",
      body: 'Create the project with `--template cloudflare`, or pair `adeptus({ adapter: "cloudflare" })` with `cloudflare()` from `@cloudflare/vite-plugin`. The Worker hands every request to `createWorker` from `@adeptus/core/worker`, which serves documents, endpoints and actions and reads static files through the `ASSETS` binding. Give the Worker the requests first and keep HTML and not-found handling to Adeptus: `htmlHandling: "none"`, `notFoundHandling: "none"` and `runWorkerFirst: true`. Deploy with the Cloudflare CLI (`npm run deploy` runs `vp build && cf deploy --prebuilt`); check the Worker name first.\n\n`createWorker(entry)` shares one entry, and its `appLayer`, across the isolate. Pass a function `(env, ctx) => entry` to build services from the Worker\'s bindings; the request\'s services then live until its response body ends (`ctx.waitUntil`).',
      file: "worker.ts",
      code: `import { createWorker } from "@adeptus/core/worker"
import * as entry from "./src/.adeptus/entry.server"

export default createWorker(entry)`,
    },
    {
      id: "cloudflare-config",
      subsection: true,
      title: "Worker configuration",
      file: "cloudflare.config.ts",
      body: "The `cloudflare` template writes this configuration for the `cf` CLI.",
      code: `import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "trail-notes",
    entrypoint: "./worker.ts",
    compatibilityDate: "2026-12-09",
    compatibilityFlags: ["global_fetch_strictly_public"],
    workersDev: true,
    env: { ASSETS: bindings.assets() },
    assets: { htmlHandling: "none", notFoundHandling: "none", runWorkerFirst: true },
  },
})`,
    },
    {
      id: "fetch",
      title: "Bun, Deno and other Fetch runtimes",
      body: "With `adeptus({ adapter: \"fetch\" })`, the build writes `dist/server/fetch.mjs`, which exports `fetch(request)` (and a default `{ fetch }`). It answers documents, query endpoints and form actions with the built shell inlined. It does not read `dist/client`: put the runtime's static file serving in front of it for `/assets/` and the other public files. The adapter is tested on Node's Fetch implementation; check your runtime's streaming and `Request.signal` behavior before relying on streamed resources.",
      file: "server.ts · Bun",
      code: `import { fetch as app } from "./dist/server/fetch.mjs"

Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  async fetch(request) {
    const { pathname } = new URL(request.url)
    const file = Bun.file("dist/client" + pathname)
    if (pathname.startsWith("/assets/") && await file.exists()) {
      return new Response(file, { headers: { "cache-control": "public, max-age=31536000, immutable" } })
    }
    return app(request)
  },
})`,
    },
    {
      id: "static-and-spa-hosts",
      title: "Static and SPA hosts",
      body: "A static build writes `index.html` per page directory and a `404.html`. Configure the host to serve directory indexes, to answer missing paths with `404.html` and a 404 status, and to accept a trailing slash. A SPA build needs a fallback from every document path to `index.html`; exclude `/assets/` and your API paths from the fallback so missing files still answer 404. Neither has form actions, sessions or a CSP header from Adeptus: add headers in the host's configuration.",
    },
  ],
}

export const vitePlugin: Article = {
  slug: "vite-plugin",
  title: "Vite plugin and CLI",
  summary:
    "Every option of adeptus(), the combinations it refuses, what it generates, how edits reload during development, and the adeptus sync command.",
  group: "Reference",
  sections: [
    {
      id: "options",
      title: "Options of adeptus()",
      body: "Import `adeptus` from `@adeptus/core/vite` and put it in `plugins`. Every option is optional.",
      table: {
        headers: ["Option", "What it does"],
        rows: [
          [
            "`output`",
            '`"server"` (default): server rendering, `dist/client` and `dist/server`. `"static"`: HTML files in `dist/`. `"spa"`: a browser-only app in `dist/`.',
          ],
          [
            "`adapter`",
            'For server output: `"node"` (default, writes `dist/server/start.mjs`), `"fetch"` (writes `dist/server/fetch.mjs`) or `"cloudflare"` (the Cloudflare plugin builds the Worker).',
          ],
          [
            "`hydrate`",
            "Server and SPA builds always start the browser router. Static builds ship HTML without client JavaScript by default. Set `hydrate: true` to enable client navigation on a static site.",
          ],
          [
            "`prerender`",
            "For static output: the exact URLs to write. Defaults to `pagePaths` exported by `src/app.ts`, else every literal path.",
          ],
          [
            "`sitemap`",
            'For static output, pass `{ origin: "https://example.com" }` to write `sitemap.xml` for the prerendered pages. The plugin also writes a `robots.txt` pointing to the sitemap unless you supply `public/robots.txt`.',
          ],
          [
            "`devtools`",
            "`true` loads the DevTools panel and serves the bridge and MCP endpoint in development. `{ actions: true }` adds server action timings; `{ headless: { token } }` accepts headless runs; `{ remoteBridge: true }` serves the bridge beyond loopback.",
          ],
          [
            "`apiPrefixes`",
            'Paths that belong to endpoints and are checked before static files. Replaces the default `["/api", "/_data"]`. A page under one of them is refused with `PageUnderEndpoint`.',
          ],
          [
            "`scriptNonce`",
            "For server output: a fresh script nonce and CSP header per production document. On by default.",
          ],
          ["`spaDev`", "In development, serve only the endpoints and let Vite answer documents as a SPA."],
          [
            "`customHost`",
            "Build both environments but write no Node launcher: your own host imports `dist/server/entry.server.js`.",
          ],
        ],
      },
    },
    {
      id: "refused",
      subsection: true,
      title: "Combinations the plugin refuses",
      body: "The plugin stops the build with a message for these:",
      list: [
        '`adapter: "cloudflare"` with `output` other than `"server"`: publish static or SPA assets directly.',
        '`adapter: "cloudflare"` without the Cloudflare plugin (or Alchemy) in the Vite plugins.',
        '`prerender` without `output: "static"`.',
        '`hydrate: false` without `output: "static"`.',
        "`devtools: { actions: true }` on a dev server that does not listen on a private loopback address.",
        "A static `index.html` with scripts and `hydrate` off.",
        "A browser import of a server module (`*.server.ts`, `src/entry.server.ts`).",
      ],
    },
    {
      id: "generated",
      title: "What the plugin generates",
      body: 'Without your own files, the plugin generates the HTML shell (with a `<main id="view">` outlet and `src/style.css` when present), the browser entry and the server entry. Add `index.html`, `src/entry.client.ts` or `src/entry.server.ts` to replace one; restart Vite after adding or removing one. The generated browser entry mounts the `app` exported by `src/app.ts`, provides the endpoints in its `queries` export and the options in its `client` export. The generated server entry reads `src/app.server.ts` (`appLayer`, `services`, `options`, `dispose`) and every `src/**/*.actions.server.ts` module\'s default export.',
    },
    {
      id: "dev-reload",
      subsection: true,
      title: "What an edit reloads in development",
      list: [
        "**A module the browser imports** (`src/app.ts`, a view, a component): the generated browser entry disposes the mounted app and starts it again on the new code. Component state and the browser cache start over; the URL stays.",
        "**A server module** (`src/app.server.ts`, an action module, a `.server.ts` module): the next request loads the new server entry. Its application services are released once the requests that use them end.",
        "**Adding or removing an action module**: the plugin regenerates `src/.adeptus/` and the server imports.",
        "**`index.html`, a custom entry added or removed, `vite.config.ts`**: restart Vite.",
      ],
      body: "Vite decides what each edit invalidates; Adeptus makes the swap clean on both sides.",
    },
    {
      id: "cli",
      title: "The adeptus CLI",
      body: "`@adeptus/core` installs an `adeptus` command. `adeptus sync` writes `src/.adeptus/`: the generated server entry with every discovered action module, and `client.check.ts`. Run it before `tsc --noEmit` so TypeScript checks the server entry's requirements and the browser entry: `tsc` then reports a service a page reads in the browser that neither `client.provide` nor the endpoints in `queries` supply, and an exported endpoint of a `Query.define`. `adeptus sync --check` writes nothing and fails when the generated files are stale, for CI. Include `src/.adeptus/*.ts` in `tsconfig.json` and keep the directory out of version control.",
      file: "package.json · scripts",
      code: `"typecheck": "adeptus sync && tsc --noEmit"`,
    },
    {
      id: "router-plugin",
      title: "routerPlugin() for your own pipeline",
      body: "`routerPlugin()` from `@adeptus/core/vite` only serves documents and endpoints in Vite's dev server and preview, for a project that builds its client and server itself. It takes `apiPrefixes` and `ssr: false` (endpoints only). With DevTools, put `devtoolsBridge()` from `@adeptus/devtools/vite` before it. `startSsr({ root, port })` starts that setup programmatically.",
    },
  ],
}

export const agents: Article = {
  slug: "agents",
  title: "Connect your agent",
  summary:
    "Give a coding agent the guides that match your installed version, and a live view of the running app through the DevTools MCP server.",
  group: "Development",
  sections: [
    {
      id: "guides",
      title: "Point the agent at the installed guides",
      body: "Projects from `create-adeptus` include an `AGENTS.md` and a `CLAUDE.md` that imports it. They list the commands and point to the guides shipped inside the packages, which match the installed version:",
      list: [
        "`node_modules/@adeptus/core/AGENTS.md`: pages, routes, data, navigation and forms, with compiled examples.",
        "`node_modules/@adeptus/core/skills/`: the `adeptus-core`, `adeptus-routing`, `adeptus-data`, `adeptus-interactions`, `adeptus-fullstack` and `adeptus-verify` skills.",
        "`node_modules/@adeptus/ui/AGENTS.md` and its `adeptus-ui` skill, and `node_modules/@adeptus/devtools/AGENTS.md`.",
        "`node_modules/effect/AGENTS.md` for Effect itself.",
      ],
    },
    {
      id: "skills",
      subsection: true,
      title: "Install the skills",
      body: "The starter links installed Adeptus skills into `.agents/skills/` and `.claude/skills/` during npm prepare. In an existing project or after skipping install scripts, run this command from the project root. It repairs generated links after a dependency moves and preserves custom skills and agent configuration.",
      file: "Terminal",
      code: `npx adeptus init`,
    },
    {
      id: "lint",
      title: "Enforce the practices with lint",
      body: "`@adeptus/core/lint` refuses patterns the guides rule out. Each message names what to write instead, so an agent can correct its own code. The starters turn the rules on: run `npm run lint`. In an existing app, add them to `vite.config.ts` and run `npx vp lint src`. `recommended` turns on every rule below, under the prefix `adeptus-app/`. To allow an exception, add an override that turns a rule off for the files that need it. The rules read one file at a time, so they do not follow a link or a request into a helper from another file. [`@adeptus/ui/lint`](/docs/ui#enforce-controls) adds the rules for controls and the DOM.",
      file: "vite.config.ts",
      code: `import { recommended } from "@adeptus/core/lint"
import { adeptus } from "@adeptus/core/vite"
import { defineConfig } from "vite-plus"

export default defineConfig({
  plugins: [adeptus()],
  lint: {
    jsPlugins: ["@adeptus/core/lint"],
    overrides: [{ files: ["src/**"], excludeFiles: ["src/**/*.test.ts"], rules: recommended }],
  },
})`,
      table: {
        headers: ["Rule", "What it refuses, and what to write"],
        rows: [
          [
            "`no-built-href`",
            'A link joined from strings, such as `"/trails/" + name`. Use `page.href`, `page.hrefSelf` or `app.href`.',
          ],
          [
            "`no-browser-navigation`",
            "`history.pushState`, `history.back` or writing `location.href`. Use the `Navigator` service, or `tools.navigate` in a ref.",
          ],
          [
            "`no-fetch-in-view`",
            "`fetch`, `EventSource` or `WebSocket` in a view, component or ref. Use `load`, `query` or `resources`, or a service the page `provides`.",
          ],
          [
            "`no-browser-in-loader`",
            "`window`, `document` or `localStorage` in a loader, query or guard. Use the loader's `params`, `search` or `url`, or a page service.",
          ],
          [
            "`no-run-in-view`",
            "`Effect.runSync`, `runPromise` or `runFork` in a page or component. Return the Effect.",
          ],
          [
            "`no-module-state`",
            "A module variable, `Map` or `Ref` that functions change. Use component state, a `SubscriptionRef` service or `Query.define`.",
          ],
          ["`no-tag-chain`", "A chain of `_tag` checks on one value, or a `switch` over it. Use `Match.valueTags`."],
          [
            "`no-random-id`",
            "A control or element `id` from `Math.random`, `randomUUID` or a counter. Use a fixed id, or one built from the row's props.",
          ],
          [
            "`data-before-view`",
            "A `query` or `load` that takes `params` or `search` and is written after the `head`, `actions` or `view` that reads it. Write it first, so TypeScript infers `data`.",
          ],
        ],
      },
    },
    {
      id: "mcp",
      title: "Register the DevTools MCP server",
      body: "With `adeptus({ devtools: true })` (enabled by the `app`, `spa` and `cloudflare` templates), `npm run dev` serves a Streamable HTTP MCP server at `/__adeptus/mcp` and prints its URL. The templates register it in `.mcp.json` for port 5173; change the port there if Vite picks another. Open the app in a browser tab: the tools act on connected tabs.",
      table: {
        headers: ["Client", "How to add it"],
        rows: [
          [
            "Claude Code",
            "`claude mcp add --transport http adeptus http://localhost:5173/__adeptus/mcp`, or the project's `.mcp.json`.",
          ],
          [
            "`.mcp.json` (Claude Code and others that read it)",
            '`{ "mcpServers": { "adeptus": { "type": "http", "url": "http://localhost:5173/__adeptus/mcp" } } }`',
          ],
          ["Cursor", "The same `mcpServers` entry with `url` in `.cursor/mcp.json`."],
          [
            "Codex CLI",
            "An HTTP MCP server entry for the same URL in its configuration; check your version's documentation for the exact key.",
          ],
        ],
      },
    },
    {
      id: "weather-trace",
      title: "Trace a slow page with your agent",
      body: "Use the [Weather example](/docs/examples#weather) to reproduce the investigation on the homepage. Start its dev server, connect your agent to the MCP URL it prints and open `/city/zurich` in a dedicated tab. Give your agent this prompt.",
      code: `Use the Adeptus MCP in the Weather tab. Add a 1,200 ms delay to
weather-city, then navigate to /city/madrid. Which operation held
up the page? How much of its time came from the delay? Show me
the evidence and clear the rule even if the navigation fails.`,
      file: "Agent prompt",
    },
    {
      id: "read-weather-trace",
      title: "Check the diagnosis",
      subsection: true,
      body: "The slowest loader tells you where the time went. The journal tells you how much of it came from the rule. Here’s how to check the agent’s answer against the two runs on the homepage.",
      list: [
        'Use `list_tabs` to select the Weather tab. Pass its `tabId` on each call. Call `set_chaos_rule` with `{ match: "weather-city", delayMillis: 1200 }` and call `navigate` with `{ href: "/city/madrid" }`.',
        "Read `get_bottleneck` after the navigation commits. In the recorded run, the trip took 1,260 ms. The `weather-city` loader accounted for 1,218.7 ms. That tells you where to look.",
        "Find the matching `LoaderEnded` event in `get_trace` for that navigation. Its `simulatedMillis` was 1,200.3. The loader succeeded and spent almost all of its time waiting on the test rule.",
        "Call `clear_chaos_rules` in the dedicated tab. Open a fresh tab at `/city/zurich`, select its new ID and repeat the navigation without the delay. A fresh tab avoids reusing Madrid’s in-memory data.",
      ],
      note: "The second run took 90 ms. Both recordings used Weather’s fallback data with the external provider offline. Your timings will vary. Check that the simulated wait is gone and the screen is `Ready`.",
    },
    {
      id: "tools",
      title: "The tools",
      body: "Use `list_tabs` to find the tab ID. The other tools accept an optional `tabId`. With one tab connected, it is picked automatically.",
      table: {
        headers: ["Tool", "What it does"],
        rows: [
          ["`list_tabs`", "Read: the connected tabs and where each is."],
          [
            "`get_snapshot`",
            "Read the address, screen, pending navigation, route levels, cache, optimistic overlays and Chaos Lab state. If the tab times out, the last snapshot is marked `fresh: false`.",
          ],
          [
            "`get_trace`",
            'Read: the latest events with spans, filtered by navigation, tags, route or origin; `view: "summary"` for counts and failures; a cursor to page.',
          ],
          ["`get_chain`", "Read: the causal chain of an event's `operationId` and `origin`."],
          ["`get_bottleneck`", "Read: the critical path of the latest committed navigation."],
          [
            "`get_findings`",
            "Read: Advisor findings for the tab's retained events and cache, including dismissed cards. `fresh: false` means the tab didn't return a new snapshot in time.",
          ],
          ["`get_hydration_report`", "Read: whether the browser adopted the server's HTML and data, and why not."],
          ["`get_console`", "Read: uncaught errors, rejections and console errors and warnings."],
          [
            "`get_dom`",
            "Read: an accessible outline under a selector. It skips `display: none` subtrees and controls with `visibility: hidden` and omits form values.",
          ],
          [
            "`get_recording`, `export_vitest`",
            "Read: the journal as a replay recording, or a Vitest file that replays it against `src/app.ts`.",
          ],
          ["`wait_for_idle`", "Read: waits until nothing is pending and the journal is quiet."],
          [
            "`navigate`, `back`, `forward`, `reload`",
            "Write: move the tab and wait until the navigation ends; returns its outcome, screen and duration.",
          ],
          ["`invalidate`", "Write: make cache keys stale, as a query's `invalidate` does."],
          [
            "`set_chaos_rule`, `clear_chaos_rules`, `release_all_held`",
            'Delay, fail or hold loaders, actions or streams. For native EventSource URLs created with `yield* Transport.eventSourceUrl(path)`, use `{ target: "sse", match: "/api/turns/:id/events", drop: true, failNextReconnect: 502 }` to drop open connections and fail their next retry once. Clearing rules leaves holds in place. Use `release_all_held` to resume them.',
          ],
          ["`clear_journal`", "Write: forget the tab's retained events."],
        ],
      },
    },
    {
      id: "loop",
      title: "A verification loop",
      list: [
        "Run `npm run typecheck`, `npm run lint` and `npm test` after each change. A lint message names what to write instead; see [Enforce the practices](/docs/agents#lint).",
        'Open the page in a tab, call `list_tabs`, then call `navigate` with the path in `href`, for example `{ "href": "/orders" }`.',
        "Read `get_console` for errors and `get_dom` for what the reader sees.",
        "After a reload of a server-rendered URL, `get_hydration_report` says whether hydration reused the server's work.",
        'For a slow page, `get_trace` with `view: "summary"`, then `get_bottleneck` and `get_chain`.',
        "For pending and error screens, `set_chaos_rule` on the route, navigate, then `clear_chaos_rules` and `release_all_held`.",
        "Record from page load and save the source returned by `export_vitest` under `test/`. Review the captured data and supply synthetic form inputs. If the routes require services, export a `replayLayer()` factory alongside `app` that returns a test Layer. Run typecheck and Vitest before and after the fix.",
      ],
      body: "The `adeptus-verify` skill walks an agent through the same steps.",
    },
    {
      id: "webmcp",
      title: "WebMCP in the page",
      body: "In a browser with WebMCP support, `Devtools.layer({ webMcp: true })` registers `get_trace`, `get_chain`, `get_bottleneck` and `get_hydration_report` in the document itself, for agents that run in the browser. They are read-only and redacted: URLs hidden, cache keys aliased, payloads and error details left out. Registration is off by default and ends with the layer.",
    },
    {
      id: "safety",
      title: "Keep it local",
      body: "The MCP endpoint answers only this machine's loopback requests, so a remote agent cannot reach it unless you set `devtools: { remoteBridge: true }`. Its write tools navigate tabs and inject failures: give agents a dedicated tab and test data. See [who can reach the bridge](/docs/devtools#exposure).",
    },
  ],
}

export const performance: Article = {
  slug: "performance",
  title: "Performance",
  summary:
    "What an Adeptus page costs to load, how to keep views out of the first chunk, how large lists and long sessions behave, and how to measure.",
  group: "Development",
  sections: [
    {
      id: "baseline",
      title: "The baseline cost",
      body: "The two-page `app` starter built with Adeptus 0.4.0 and Effect 4.2.1 produced about 432 kB of client JavaScript, 152 kB gzipped. That includes Effect, the router, the renderer, the DOM outlet, caching and navigation. Check the size of your own build with `npm run build`. The Node server sends assets uncompressed, so put a proxy or CDN that compresses in front of it.",
    },
    {
      id: "split",
      title: "Keep views out of the first chunk",
      body: "`Page.lazy` moves a page's view into a module of its own, loaded alongside the page's data the first time it is needed. A slow module download can still delay the view. The page's route, schemas and loader stay in the first chunk because the router needs them to match and load. Split the views of large or rarely visited pages, and import heavy third-party libraries inside those modules or inside `Page.elementResource`.",
      file: "src/app.ts · a lazy view",
      code: `view: Page.lazy(async () => (await import("./report.view")).reportView),`,
    },
    {
      id: "lists",
      title: "Large lists",
      body: "A template redraws what changed: keyed children move instead of being rebuilt, and a component that follows a ref redraws alone. Give rows a stable `key`. The renderer still describes every row it draws, so thousands of rows on one screen cost time on each redraw. Paginate through `search` (`?page=2`) or draw a window of rows from a component that follows the scroll position. `status.link(href)` keeps a reactive ref per address for as long as something follows it: follow the links a component draws, and use the `data-navigation` attribute in CSS for the rest.",
    },
    {
      id: "ssr",
      title: "Server rendering and streaming",
      body: "The server sends the document once the first screen's essential data is ready, then streams each resource as it resolves. Put slow reads in `resources` so they do not hold the first byte. A proxy that buffers responses undoes streaming. Documents wait at most `firstScreenTimeout` (30 seconds, then `504`) for the first screen and `streamTimeout` (60 seconds) for late resources, after which the browser loads them itself.",
    },
    {
      id: "cache-lifetime",
      title: "The cache in long sessions",
      body: "The browser's `Cache.memory` lets go of an entry nothing has read, shown or loaded for five minutes (`Cache.memoryWith({ idleTime })`). A load nobody waits for any more is ended after a grace period. Session changes empty the cache. Prefer `staleTime` or HTTP freshness over polling: freshness controls reuse and never starts timers.",
    },
    {
      id: "measure",
      title: "Measure without DevTools",
      body: "DevTools records every event and keeps snapshots for time travel, which costs time and memory. Measure production builds (`npm run build` and `npm start` or `npm run preview`) with DevTools off, in the browser's performance panel and with real network throttling. Use DevTools' Timeline and `get_bottleneck` to find *where* time goes, then confirm the gain on a production build.",
    },
  ],
}

export const troubleshooting: Article = {
  slug: "troubleshooting",
  title: "Troubleshooting",
  summary: "Common errors, what each one means, and how to fix it.",
  group: "Development",
  sections: [
    {
      id: "navigation-unsupported",
      title: "NavigationUnsupported",
      body: "`start` fails with `NavigationUnsupported` in a browser without the Navigation API. Server-rendered and static pages stay usable as ordinary documents; the generated entry ignores the error when it hydrates. A SPA has nothing to show: catch the error and draw a message. See [browser support](/docs/navigation-drivers#browser-support).",
    },
    {
      id: "empty-outlet",
      title: "The page mounts blank",
      list: [
        "`RootNotFound`: the selector passed to `start` matches no element of the document.",
        "`InvalidShell`: `index.html` lacks `<!--router-view-->` or `<!--router-tail-->`, or has them out of order.",
        "`InvalidPages`: a route ID of the tree has no entry in `WebRouter.define({ pages })`, or a key names no route.",
        "`PageUnderEndpoint`: a page's path is under an endpoint prefix (`/api`, `/_data`), where it could never render.",
        "**404 on refresh in production**: the host does not forward document URLs to the server, or a static host has no directory indexes.",
      ],
      body: "If the page mounts blank, the error usually names the cause. With the generated entry it is written into `#view` in development.",
    },
    {
      id: "hydration",
      title: "Hydration loads the data again",
      body: "The browser adopts the server's HTML and data only when they match: same address, same session identity, and a complete payload from the same build. Open DevTools or call `get_hydration_report`: it names the reason. Common causes are a browser session that differs from the server's (see [Authentication](/docs/auth#browser-identity)), a page whose level has no public schema (`ssr: true` with `load.success`), a `no-store` answer, or client and server bundles from different builds.",
    },
    {
      id: "contracts",
      title: "Contract defects",
      list: [
        "`QueryContractMismatch`: two readers of one cache entry declare different schemas. Give each query a unique name, or make the routes that share an entry share its data contract.",
        "`InvalidCacheWrite`: a value could not be written under its schema, for example a loader returning a value its `load.success` refuses. The message names the key and the issue.",
        "`InvalidQueryArgs`: a query's arguments do not encode with its `args` schema.",
        "A first screen whose value its schema cannot ship answers `500`, and the server log names the query and the issue.",
      ],
      body: "These are defects in the app's declarations, reported as soon as the read happens.",
    },
    {
      id: "invalid-template",
      title: "InvalidTemplate",
      body: "A view broke a rule of HTML. `reason` says which: `UnsupportedTag` (a tag HTML does not have, or one parsed by its own rules such as `script`), `InvalidAttribute` (a name HTML does not have, or `onclick` as an attribute: use `on`), `DuplicateKey` (two siblings with one `key`), `VoidChildren` (children in `input` or `img`), `NestedRegion` (a `ui.stream` inside another), `RegionInComponent` (a `ui.stream` in a component that follows refs), `UnknownResource` or `InvalidResource` (a resource the view does not have), `MissingSlot`. `detail` names the culprit.",
    },
    {
      id: "playwright",
      title: "Playwright waits after a form",
      body: "A form posted to an action is claimed as it is submitted, so a click on its button starts no navigation and Playwright waits for none. A link's navigation is held until its data is ready, and Playwright waits for it to commit. A form sent with `form.submit()` fires no `submit` event: the browser starts a navigation that the router cancels, and Chromium's automation keeps waiting for it. Send it with `requestSubmit()` or a click, and wait for what the reader sees, such as the status text or the new heading.",
      file: "test/e2e.spec.ts · Playwright",
      code: `await page.getByRole("button", { name: "Save" }).click()
await page.getByRole("status").getByText("Saved").waitFor()`,
    },
    {
      id: "page-inference",
      title: "TS2769 on Page.define",
      body: "`Page.define` has one overload per kind of loader, so a mistake in one option is reported as \"No overload matches this call\". Read the last overload's message: it is usually the one you meant. Check that `load` returns what `load.success` describes, that `query` returns a `Route.query(...)`, and that every `:segment` of `path` is in `params`. When a page and a component refer to each other (the component follows `status.action(page, intent)`), annotate the view's return type so TypeScript can finish inferring the page: `view: (page, ui): Page.TemplateRoot<RouterStatus> => ...`. A function given as `onLoadError` may need its parameter annotated with the loader's error type.",
    },
    {
      id: "redirect-loop",
      title: "RedirectLoop",
      body: "A navigation followed more than five redirects in a row, or a guard redirected to the address it guards. Check guards that redirect to a page whose own guard redirects back, such as a sign-in page that requires a session.",
    },
  ],
}

export const comparison: Article = {
  slug: "comparison",
  title: "Comparison",
  summary: "Compare navigation, data storage and agent tooling in Adeptus, Next.js, Remix 3 and TanStack Start.",
  group: "Reference",
  sections: [
    {
      id: "shape",
      title: "What is different",
      table: {
        headers: ["Topic", "Adeptus"],
        rows: [
          [
            "Data before the screen",
            "By default, the current page stays interactive until the destination is ready. Where the browser supports precommit, its Stop button and spinner follow the pending navigation.",
          ],
          [
            "Where loaders run",
            "A page's `load` can run on the server for the first document when you set `ssr: true`. Client navigations run it **in the browser**. Keep server-only reads behind `Query.Service` endpoints.",
          ],
          [
            "Views",
            "Templates written with `ui.el(tag, attributes, ...children)`. No JSX, no React, Vue or Svelte interop today.",
          ],
          [
            "Effects and services",
            "Loaders, guards and actions are Effects with typed errors; services are Effect Layers scoped to routes, requests or the app.",
          ],
          [
            "Cache",
            "A store keyed by query and arguments, with HTTP freshness, tags and dependency tracking between queries; memory by default in the browser, none on the server.",
          ],
          ["Testing", "The same router runs in memory with `TestClock`: navigation tests need no DOM."],
          ["Tooling", "A DevTools panel and an MCP server for the running app."],
        ],
      },
      body: "Adeptus is closest in spirit to React Router's data APIs and TanStack Router's typed search, with Effect underneath.",
    },
    {
      id: "scope",
      title: "How to read the comparison",
      body: `The [homepage tables](/#compare) compare documented capabilities in Adeptus ${version}, the Next.js App Router, Remix 3 and TanStack Start for React with TanStack Router. They follow the feature-by-feature format of the [TanStack Query comparison](https://tanstack.com/query/latest/docs/framework/react/comparison). The tables describe what ships with each stack. They do not measure speed.`,
      list: [
        "**Built in** includes opt-in features of the framework and its UI runtime. Both React stacks can use [useOptimistic](https://react.dev/reference/react/useOptimistic).",
        "**Separate package** means the named integration supplies the capability, even if a starter installs it for you. **App code** means you implement the behavior using the APIs provided.",
        "**No documented equivalent** means we found no matching feature in the named product. A plugin or custom implementation may still be possible.",
      ],
    },
    {
      id: "frameworks",
      title: "Routing and storage in each framework",
      body: "Storage covers three different jobs here. A router cache reuses data across navigations, browser storage can keep that data after a reload, and file storage holds objects such as uploaded images.",
      list: [
        "**Adeptus** uses the [Navigation API](/docs/navigation-drivers#browser-support) in supported browsers and offers a [memory driver](/docs/navigation-drivers#in-memory-driver) for tests. You can [choose when to commit](/docs/navigation#choose-when-to-commit) and [prefetch links](/docs/navigation#prefetch).",
        "**Next.js** integrates [link prefetching, streaming and the History API](https://nextjs.org/docs/app/getting-started/linking-and-navigating). [Typed routes](https://nextjs.org/docs/app/api-reference/config/next-config-js/typedRoutes) are opt-in. [Revalidation](https://nextjs.org/docs/app/getting-started/revalidating) targets paths or tags. Its [custom cache handlers](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheHandlers) manage server storage.",
        "**Remix 3** builds links from [route maps](https://docs.remix.run/api/router/). [Frames](https://docs.remix.run/api/component/) use the Navigation API where supported and fall back to document navigation. A custom frame resolver can choose how to cache HTML. Remix also provides [link prefetching and frame updates](https://docs.remix.run/interactivity/), [validation for URLSearchParams](https://docs.remix.run/api/data-schema/) and [S3 file storage](https://docs.remix.run/api/file-storage/s3/).",
        "**TanStack Start** includes TanStack Router’s [browser and memory history](https://tanstack.com/router/latest/docs/guide/history-types), [search validation](https://tanstack.com/router/latest/docs/guide/search-params), [preloading](https://tanstack.com/router/latest/docs/guide/preloading) and [in-memory loader cache](https://tanstack.com/router/latest/docs/guide/data-loading). [TanStack Query](https://tanstack.com/start/latest/docs/framework/react/guide/tanstack-query) adds a separate query cache with [persistence adapters](https://tanstack.com/query/latest/docs/framework/react/plugins/persistQueryClient).",
      ],
      note: "In Adeptus, a page that reads an author through an article query can [refresh both when the author changes](/docs/cache#invalidate-an-entry). [Cache storage](/docs/cache#choose-storage) determines where results live. [History snapshots](/docs/cache#history-and-session) belong to one entry and session. A page can save an eligible snapshot even with `Cache.none`. An HTTP `no-store` response rules out both.",
    },
    {
      id: "devtools",
      title: "DevTools and AI support",
      body: "The DevTools rows compare each project’s official development tools, including separately installed panels. A runtime MCP endpoint lets a coding agent talk to the dev server. WebMCP lets a supported browser call tools registered by the page.",
      list: [
        "**Adeptus** includes [agent guides and skills](/docs/agents#guides). The `app`, `spa` and `cloudflare` starters install [Adeptus DevTools](/docs/devtools#install-devtools). Pick an element, trace its [navigation timeline](/docs/devtools#timeline) and review [earlier screen snapshots](/docs/devtools#features). Snapshots show recorded state without rerunning effects. The optional [WebMCP tools](/docs/devtools#panel-options) read the trace, event chain, bottleneck and hydration report.",
        "**Next.js** shows [rendering mode and build status](https://nextjs.org/blog/next-15-2) in its development indicator. It ships [version-matched docs](https://nextjs.org/docs/app/guides/ai-agents) from 16.2. Agents can list routes using [the MCP endpoint](https://nextjs.org/docs/app/guides/mcp).",
        "**Remix 3** supplies a [coding agent skill](https://docs.remix.run/) and a [CLI](https://docs.remix.run/api/cli/) that prints the route tree and inspects asset mappings.",
        "**TanStack Start** ships [agent skills](https://github.com/TanStack/router/blob/main/packages/react-start/skills/react-start/SKILL.md). Install [Router Devtools](https://tanstack.com/router/latest/docs/devtools) to see [active matches and parameters](https://tanstack.com/router/latest/docs/how-to/debug-router-issues). [TanStack Devtools](https://tanstack.com/devtools/latest) supports custom panels, including [time travel you implement](https://tanstack.com/devtools/latest/docs/bidirectional-communication). The [CLI MCP server was removed](https://tanstack.com/cli/latest/docs/mcp-migration).",
      ],
    },
    {
      id: "agent-tools",
      title: "What the agent can observe and control",
      body: "With permission to read files and run commands, [Claude Opus](https://code.claude.com/docs/en/model-config) in [Claude Code](https://code.claude.com/docs/en/how-claude-code-works) can inspect source and run tests in any of these projects. The last table compares tools that connect to a running app.",
      list: [
        "**Adeptus MCP** can identify a slow load, then hold just that route or key with [set_chaos_rule](/docs/agents#tools). Start B, open C while B is pending, then clear the rule and release held loads. Try the same ordering in the [navigation demo](/docs/testing#interrupt-navigation).",
        "**Next.js MCP** exposes [page metadata, development logs, errors and Server Action lookups](https://nextjs.org/docs/app/guides/mcp) in Next.js 16 and later. With Turbopack, `compile_route` checks a route without a page request. Enable experimental Request Insights for server fetches, cache behavior and request timelines. [Next.js DevTools MCP](https://github.com/vercel/next-devtools-mcp) provides a `browser_eval` gateway to the separate `agent-browser` CLI.",
        "**Chrome DevTools MCP** captures [performance traces, network requests and screenshots](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md). Throttling changes conditions across the page. Use the trace to see when the browser painted after a load finished.",
        "**TanStack WebMCP** lets an agent in the browser call [tools you register](https://tanstack.com/devtools/latest/docs/webmcp-tools). You supply callbacks that expose the state you want the agent to read.",
      ],
      note: "`export_vitest` returns test source. Save it and run it. Replay restores initial cache entries and checks client navigation, screen outcomes and route behavior in memory. To check where Back should go, add the [history assertion](/docs/testing#interrupt-navigation). Keep a browser test for what actually paints.",
    },
    {
      id: "missing",
      title: "What it does not have",
      list: [
        "JSX or a component model from another library. Plan to port views.",
        "Partial prerendering.",
        "An image component, a font loader or built-in i18n.",
        "A plugin ecosystem: Adeptus is pre-1.0 and its APIs can change in a minor release (see [Versioning](/docs/versioning)).",
        "A small runtime: the starter measured about 152 kB gzipped (see [Performance](/docs/performance)).",
      ],
      body: "Choose another framework if any of these is essential today.",
    },
  ],
}

export const versioning: Article = {
  slug: "versioning",
  title: "Versioning and changes",
  summary: "What a version number promises before 1.0, which packages move together, and where to read what changed.",
  group: "Reference",
  sections: [
    {
      id: "upgrade-head",
      title: "Update document metadata callbacks",
      body: "`Page.define`’s `head` and `Page.head` now receive failed loads too. Instead of destructuring `data` in the callback parameter, check `page._tag` first. Read `page.data` on `Ready` and `page.error` on `Failed`. Return `{}` on failure to keep the framework fallback, or [set a title for the error screen](/docs/api-reference#metadata). Static heads need no changes.",
    },
    {
      id: "upgrade-0-4",
      title: "Upgrade from 0.3 to 0.4",
      body: "The default browser and server caches remain `Cache.memory` and `Cache.none`. Persistent caches start empty on upgrade. The new layout separates query families from individual entries. It ignores previously stored records and leaves those bytes untouched.",
      list: [
        "Rename custom loader keys starting with `query-family:`. Use the query’s `invalidateAll` method to expire a family and `invalidate(args)` for one member.",
        "For shared writes, use [the atomic IndexedDB layer](/docs/cache#shared-cache). Existing text adapters still provide best-effort coordination.",
        "For custom hydration, replace `adopt(..., { ifVersion })` and `store.revoke` with [a scoped reservation](/docs/extending#reservations). The router already manages reservations for shipped data.",
      ],
    },
    {
      id: "upgrade-0-3",
      title: "Upgrade from 0.2 to 0.3",
      body: "Install the Adeptus packages you use at the same exact version. In `Page.define`, `App.layout` and `Route.define`, move the loader function into `load.run`. Rename `dataSchema` to `load.success` and `errorSchema` to `load.error`. Move `key`, `tags`, `staleTime` and `freshness` inside `load`. Keep `ssr`, `persist` and `commit` on the page or layout.",
      file: "src/trail.ts",
      code: `import { Effect, Schema } from "effect"
import { Page } from "@adeptus/core/web"

export const trail = Page.define({
  path: "/trails/:name",
  params: { name: Schema.String },
  ssr: true,
  load: {
    run: ({ params }) => Effect.succeed("Notes for " + params.name),
    success: Schema.String,
    staleTime: "30 seconds",
  },
  head: (page) => (page._tag === "Ready" ? { title: page.data } : {}),
  view: (page, { el }) => el("h1", {}, page.data),
})`,
      list: [
        "Keep `load: read` for a client loader without options. With `ssr: true`, provide `load.success` and cover every typed failure except redirects with `load.error` or handle it in `run`. Only encode fields the browser may see.",
        "A `query` uses its own schemas and renders on the server by default. Setting `ssr: false` on a layout or page defers the whole matched branch to the browser.",
        "After a save, omitting `invalidates` revalidates the screen and nested query reads. Return specific targets to refresh them and their dependents, or return `[]` to skip additional invalidation. Optimistic updates still reconcile their own key.",
        "`Cache.none` shares compatible work in flight and retains no answers. An explicit `persist: true` can still save eligible snapshots for history restoration. A `no-store` response rules out both forms of reuse.",
        "In DevTools, `LoadJoined` identifies a reader that joined ongoing work. `CacheHit` identifies a retained answer. Update exhaustive journal event handlers to cover `LoadJoined`.",
      ],
    },
    {
      id: "policy",
      title: "Before 1.0",
      list: [
        "A minor release (`0.3.0`) can change or remove public APIs. Its changelog entry lists each breaking change with the code to update.",
        "A patch release (`0.3.1`) only fixes bugs, improves documentation or adds APIs.",
        "`@adeptus/core`, `@adeptus/ui`, `@adeptus/devtools` and `create-adeptus` are released together with the same version. Keep the packages you use at the same version. The UI and DevTools packages require matching versions of their Adeptus peers.",
        "Effect is a peer dependency on the 4.2 line (`~4.2.0`). Changing the supported line requires a minor release.",
        "`@adeptus/core/advanced`, `@adeptus/core/web/advanced` and the DevTools wire formats are for adapter authors and can change in any minor release.",
        "`@adeptus/ui` is experimental and pins an exact beta of `@ui-sdk/core`.",
      ],
      body: "Adeptus is pre-1.0. The rules below hold until 1.0.",
    },
    {
      id: "runtimes",
      title: "Supported runtimes",
      body: "Node.js `^22.18.0 || ^24.11.0 || >=26.15.1` (the Cloudflare template requires `^22.23.0 || ^24.22.0 || ^26.15.1`), current Chromium and WebKit, and Cloudflare Workers. Browsers without the Navigation API get server-rendered documents only.",
    },
    {
      id: "changelog",
      title: "Read what changed",
      body: "The [CHANGELOG](https://github.com/adeptus-org/adeptus/blob/main/CHANGELOG.md) lists every release, grouped into Added, Changed, Fixed, Security and Removed. Each package's README, `AGENTS.md` and skills ship with it and match the installed version, so an upgrade brings its own guides.",
    },
  ],
}

export const extending: Article = {
  slug: "extending",
  title: "Extending Adeptus",
  summary: "The ports behind the router (history, cache, store, renderer) and what it takes to replace one.",
  group: "Architecture",
  sections: [
    {
      id: "ports",
      title: "The ports",
      body: "The router asks its Layer for a few services and never reaches past them. Replacing one is a matter of providing another Layer.",
      table: {
        headers: ["Port", "What it is for"],
        rows: [
          [
            "`Navigation` (`@adeptus/core/navigation`)",
            "Where history lives: `layerBrowser` (Navigation API) or `layerMemory`. A host with its own history implements the service: each member an Effect, and `navigate` told where the entry goes, its state and what to run if the history aborts it.",
          ],
          [
            "`Cache` (`@adeptus/core/cache`)",
            "Choose retention and coordination. Use `Cache.atomic(Cache.indexedDB(name))` for shared transactions, `memory` for one mount or request, or `none` for one-shot reads. Text storage is best effort.",
          ],
          [
            "`Store`, `Loads` (`@adeptus/core/advanced`)",
            "The store over the cache and the loads in flight. Tests use `Store.none`.",
          ],
          [
            "`SessionIdentity` (`@adeptus/core`)",
            "Whose data it is: `Session.anonymous`, `fixed`, `fromRef`, or your own service.",
          ],
          [
            "`ViewRenderer` (`@adeptus/core/renderer`)",
            "What draws the views: the template renderer by default (`@adeptus/core/renderer/template`).",
          ],
          [
            "`Renderer` (`@adeptus/core/advanced`)",
            "How a screen is prepared and committed: `Renderer.headless` in tests.",
          ],
        ],
      },
    },
    {
      id: "storage",
      title: "Keep the cache in another store",
      body: "A text adapter implements `CacheStorage` from `@adeptus/core/cache`. Its `get`, `set` and `remove` effects operate on text by `DataKey`. Its scoped `changes` effect subscribes to external writes and returns a stream of changed keys. Use `Cache.over(storageLayer)` for this port or `Cache.storage(kvLayer)` for an Effect `KeyValueStore`. Neither can guarantee atomic writes across sessions.",
      list: [
        "For atomic publication, supply `Cache.atomic(layer)` with a layer for `Cache.AtomicStorage`. Use `Cache.indexedDB(name)` in the browser or share one `Cache.atomicMemory` instance in tests.",
        "Implement `read` and `commit`. In one transaction, compare every check including absent values, advance every marker with `Cache.nextMarker`, and apply all writes and deletions. Return `false` on conflict without changing storage. Report failures through `CacheStorageError`.",
        "Use `store.mutations.set` and `update` for an acceptance boolean. An update needs a current local value and runs its callback at most once. An accepted `store.mutations.expire` returns `Some(keys)`, possibly empty. A rejected expiry returns `None`. Atomic storage failures use the error channel. Text adapters acknowledge local changes only.",
      ],
    },
    {
      id: "reservations",
      title: "Reserve before fetching a shipped answer",
      body: "Custom adapters should reserve the target and declare dependencies before starting a request. Use `keys` for exact entries, `queries` for any member of a family and `tags` for explicit invalidation. A change to one member leaves its siblings valid. Expiring a family also reaches pending reads of its first member.",
      file: "src/shipment.ts",
      code: `import { Effect, Schema } from "effect"
import { Store } from "@adeptus/core/advanced"

export const receive = (fetchSummary: Effect.Effect<string>) =>
  Effect.scoped(Effect.gen(function* () {
    const store = yield* Store.Store
    const pending = yield* store.reserve("summary", { queries: ["items"] })
    const data = yield* fetchSummary
    return yield* pending.adopt(data, {
      schema: Schema.String,
      lifetime: { freshFor: 30_000, usableFor: 60_000 },
    })
  }))`,
      note: "The first `adopt` or `revoke` consumes the reservation. Adoption returns `Stored`, `Delivered` for one-shot use, or `Rejected`. Discard a rejected answer. Closing the scope or rotating the session prevents a pending attempt from submitting. A write already submitted finishes in its original partition.",
    },
    {
      id: "renderer",
      title: "Draw with another renderer",
      body: "A `ViewRenderer` mounts the views of a screen into the outlet. It draws from the router's `Drawing`, a key of its own beside the router's service (`yield* AppRouter.Drawing`), which app code never needs. It registers synchronous drawing with `drawing.subscribeRenderer(draw)`: its result says whether it drew, and a failure it returns fails the commit as a defect of that navigation. `drawing.forScreen(effect)` runs work that lives as long as the screen, `drawing.retryResource(key)` re-reads one resource, and `yield* router.urlAt(delta)` reads the history around the current entry. A custom history adapter awaits `commit.render` to decide scrolling: preserve it on `reused`, apply the destination's policy on `replaced`, and leave it to the winner on `superseded`.",
    },
    {
      id: "reference",
      title: "Read the signatures",
      body: "The [API reference](/api) groups public TypeScript exports by entry point. For the full text of a truncated declaration, open its definition in your editor.",
    },
  ],
}
