/**
 * The router's devtools for the browser: a panel over the page with what the router
 * did (`Journal`), cache dependency graph, optimistic & chaos lab, routes/scopes/SSR
 * inspection, and optional Vite dev bridge. The journal itself is the package root's
 * `Journal`, with no DOM; this is one of its readers.
 */
export * as Devtools from "./Devtools"
export * as Rows from "./Rows"
export * as Bridge from "./Bridge"
