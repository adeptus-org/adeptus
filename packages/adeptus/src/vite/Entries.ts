/** Generated modules resolve all framework and application imports from the project root. */
export const clientPath = "/__adeptus/client.js"
export const serverPath = "/__adeptus/entry.server.js"

// Only the static, hydrated build needs to accommodate directory indexes.
export const staticLocation = `
{
  const key = document.documentElement.getAttribute("data-adeptus-static")
  if (key) {
    const route = decodeURIComponent(key)
    const url = new URL(location.href)
    const folder = route.endsWith("/") ? route : route + "/"
    if (url.pathname !== route && (url.pathname === folder ||
        url.pathname === folder + "index.html" || url.pathname + "/" === route)) {
      url.pathname = route
      history.replaceState(history.state, "", url)
    }
  }
}
`

const application = `
import * as source from "/src/app.ts"
const { default: main, app = main, queries, client, pagePaths } = { ...source }
if (!app?.tree) throw new Error("Export app or a default App.define(...) from src/app.ts")
`

/** What a reader is told when the browser cannot run a client-rendered app: what to do, not the error. */
export const unsupportedBrowser =
  "This page needs a newer browser. Update this one, or open the page in a current version of Chrome, Edge, Firefox or Safari (26.2 or later)."

/** What the browser's console says in development of a page the server could not draw. */
export const undrawnWarning =
  "Adeptus: the server could not draw this page, so its HTML has an empty outlet until this script runs. " +
  'The dev server\'s terminal says why ("The view could not be drawn on the server"): often an element a template refuses, such as <iframe>; use Page.ref for an embed.'

/** Where a development reload keeps the scroll position it found. */
export const reloadScrollKey = "adeptus:reload-scroll"

export const clientModule = (hydrate: boolean, tools: boolean, actionTimings = false, queryTimings = false) => `
${application}
import { start, NavigationUnsupported } from "@adeptus/core/web"
import { DevDefects } from "@adeptus/core/web/advanced"
import { Query } from "@adeptus/core"
import { Layer } from "effect"
${tools ? 'import { Devtools } from "@adeptus/devtools"' : ""}
const { provide, ...options } = client ?? {}
const transport = queries?.length ? Query.client(queries) : undefined
const mounted = start(app, {
  root: "#view",
  hydrate: ${hydrate},
  ${tools ? `devtools: Devtools.layer({root: "#view", bridge: import.meta.hot, actionTimings: ${actionTimings}, queryTimings: ${queryTimings}}),` : ""}
  ...options,
  provide: provide && transport ? Layer.provideMerge(provide, transport) : provide ?? transport,
})
mounted.then(() => document.documentElement.setAttribute("data-app-ready", ""), () => undefined)
mounted.catch(error => {
  const unsupported = error instanceof NavigationUnsupported
  // ${hydrate ? "The server's page stays: its links and forms load whole documents." : "Nothing draws this app without the Navigation API: say so, in words a reader can act on."}
  if (unsupported && ${hydrate}) return
  console.error("Adeptus could not mount the application", error)
  const view = document.querySelector("#view")
  if (view && !view.children.length) {
    view.setAttribute("role", "alert")
    view.textContent = unsupported ? ${JSON.stringify(unsupportedBrowser)}
      : import.meta.env.DEV ? String(error) : "Unable to load this page."
  }
})
if (import.meta.hot) {
  const hot = import.meta.hot
  // A loader's defect also reaches the terminal and Vite's error overlay.
  mounted.then(app => DevDefects.forward(app, hot), () => undefined)
  const dispose = () => mounted.then(app => app.dispose(), () => undefined)
  import.meta.hot.dispose(dispose)
  // A ready page the server could not draw (a template it refuses, a view that threw)
  // is drawn here instead: in production that is a page with an empty outlet until the
  // script runs. Say so in the console too, not only in the dev server's terminal.
  const state = document.getElementById("router-state")?.textContent
  if (state && /"screen":"Ready"/.test(state) && /"rendered":false/.test(state)) {
    console.warn(${JSON.stringify(undrawnWarning)})
  }
  // Disposing the app empties #view, and the reload would then keep a page scrolled to
  // its top: where the reader was goes through the reload in sessionStorage instead.
  const scrolled = ${JSON.stringify(reloadScrollKey)}
  const kept = (sessionStorage.getItem(scrolled) ?? "").split("\\n")
  sessionStorage.removeItem(scrolled)
  if (kept.length === 3 && kept[0] === location.href) {
    const [x, y] = kept.slice(1).map(Number)
    if (Number.isFinite(x) && Number.isFinite(y)) mounted.then(() => scrollTo(x, y), () => undefined)
  }
  // A view, or src/app.ts, changed: its pages replace these while the routes keep their
  // contract, and the screen is drawn again over what it drew (the router, its store,
  // what is typed, the scroll stay). Routes that changed load the page again.
  import.meta.hot.accept("/src/app.ts", (next) => {
    if (!next) return
    const { default: nextMain, app: nextApp = nextMain } = { ...next }
    mounted.then(app => app.replace(nextApp), () => "reload").then(answer => {
      if (answer === "reload") leave().then(() => location.reload())
    })
  })
  // Release the Navigation API listener before the document loads again, where the
  // reader was kept. Otherwise the app may satisfy the reload from its previous route cache.
  const leave = () => {
    sessionStorage.setItem(scrolled, [location.href, scrollX, scrollY].join("\\n"))
    return dispose()
  }
  import.meta.hot.on("vite:beforeFullReload", ({ path }) => {
    if (!path?.endsWith(".html") || path === "/index.html" || path === location.pathname) return leave()
  })
}
`

/** `actionTimings`: a form that asks is answered with its stages' timings, on the dev server alone. */
export const serverModule = (
  nonce: boolean,
  staticSite: boolean,
  inferPaths: boolean,
  everyForm: boolean,
  actionTimings: boolean,
  queryTimings = false,
) => `
${application}
import { createServerEntry } from "@adeptus/core/server"
${staticSite ? 'import { addressRenderIds, RenderIds } from "@adeptus/core/internal"\nimport { Layer } from "effect"' : ""}
const entry = createServerEntry(app, {
  queries,
  requireEveryForm: ${everyForm},
  scriptNonce: ${nonce},
  actionTimings: ${actionTimings},
  queryTimings: ${queryTimings},
  ${staticSite ? 'headers: () => ({ "cache-control": "public, max-age=0" }),' : ""}
  ${staticSite ? "// Each page is built once: its ids come from its address, so a build is the same each time.\n  appLayer: Layer.succeed(RenderIds, addressRenderIds)," : ""}
  onClientOnly: import.meta.env.DEV ? routes => console.warn(
    "Adeptus deferred SSR for " + routes.join(", ") + ". A public loader needs ssr: true and load.success or a query."
  ) : undefined,
})
export const { render, handleRequest, apiPrefixes, dispose, pages, revalidate } = entry
${
  inferPaths
    ? `
function paths(routes) {
  return routes.flatMap(route => {
    if (route.role === "Layout") return paths(route.children)
    if (route.path.split("/").some(segment => segment.startsWith(":"))) {
      throw new Error("List public URLs for " + route.path + " in pagePaths or adeptus({ prerender: [...] }).")
    }
    return [route.path]
  })
}
const listed = pagePaths ?? paths(app.tree.mounted)
export { listed as pagePaths }
`
    : ""
}
`

export function shell(client: string | undefined, style: boolean, streaming: boolean) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    ${style ? '<link rel="stylesheet" href="/src/style.css">' : ""}
  </head>
  <body>
    <main id="view" tabindex="-1"><!--router-view--></main>
    ${client ? '<script type="module"' + (streaming ? " async" : "") + ' src="' + client + '"></script>' : ""}
    <!--router-tail-->
  </body>
</html>`
}

export const fetchMain = (template: string, apiPrefixes?: readonly string[]) => `
import { createFetchHandler } from "@adeptus/core/server"
import * as entry from "./entry.server.js"

export const fetch = createFetchHandler(entry, {
  template: ${JSON.stringify(template)},
  apiPrefixes: ${JSON.stringify(apiPrefixes)},
})
export default { fetch }
`

export const nodeMain = (apiPrefixes?: readonly string[]) => `
import { serve } from "@adeptus/core/node"
import * as entry from "./entry.server.js"

const server = await serve(entry, {
  clientDir: new URL("../client/", import.meta.url),
  apiPrefixes: ${JSON.stringify(apiPrefixes)},
})
console.log("Adeptus listening on port " + server.port + ": " + server.url)
const close = () => server.close().catch(error => {
  console.error(error)
  process.exitCode = 1
})
process.once("SIGTERM", close)
process.once("SIGINT", close)
`
