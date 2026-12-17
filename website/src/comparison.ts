import type { El } from "./view"

const support = {
  built: { symbol: "✓", label: "Built in" },
  extra: { symbol: "+", label: "Separate package" },
  custom: { symbol: "◐", label: "App code" },
  missing: { symbol: "—", label: "No documented equivalent" },
}

type Cell = { readonly kind: keyof typeof support; readonly text: string }

const built = (text: string): Cell => ({ kind: "built", text })
const extra = (text: string): Cell => ({ kind: "extra", text })
const custom = (text: string): Cell => ({ kind: "custom", text })
const missing: Cell = { kind: "missing", text: "" }

type Columns = readonly [string, string, string, string]
const frameworks: Columns = ["Adeptus", "Next.js", "Remix 3", "TanStack Start"]
type Feature = readonly [string, Cell, Cell, Cell, Cell]

const navigation: Feature[] = [
  ["Browser navigation", built("Navigation API"), built("History API"), built("Navigation API"), built("History API")],
  ["In-memory navigation", built("Memory driver"), missing, missing, built("Memory history")],
  ["Type-safe links", built("Route schemas"), built("typedRoutes"), built("Route maps"), built("Route tree")],
  [
    "Validate search params",
    built("Effect Schema"),
    custom("Parse params"),
    built("Data Schema"),
    built("validateSearch"),
  ],
  [
    "Link prefetching",
    built("Intent or viewport"),
    built("Automatic via Link"),
    built("Intent or viewport"),
    built("Intent or viewport"),
  ],
  ["Stream slower content", built("Resources"), built("Suspense"), built("Frames"), built("Deferred data")],
]

const data: Feature[] = [
  ["Client data reuse", built("Query cache"), built("Router cache"), built("Frame prefetch"), built("Loader cache")],
  [
    "Refresh after a write",
    built("Keys, tags and dependents"),
    built("Paths and tags"),
    built("Frame reload"),
    built("Router invalidation"),
  ],
  ["Track nested query reads", built("Tracked .get() calls"), missing, missing, missing],
  [
    "Persist reads in Web Storage",
    built("localStorage or sessionStorage"),
    custom("Client storage"),
    custom("Client storage"),
    extra("Query persister"),
  ],
  ["Save query data per history entry", built("Session snapshots"), missing, missing, missing],
  [
    "Custom cache storage",
    built("IndexedDB, CacheStorage or Effect KV"),
    built("Server cache handlers"),
    custom("Frame resolver"),
    extra("Query persister"),
  ],
  [
    "Optimistic updates",
    built("Actions with rollback"),
    built("useOptimistic"),
    custom("Component state"),
    built("useOptimistic"),
  ],
  ["S3 file storage adapter", missing, missing, built("FileStorage"), missing],
]

const devtools: Feature[] = [
  ["In-app DevTools", extra("Docked or pop-out"), built("Dev indicator"), missing, extra("Router panel")],
  [
    "Inspect routes",
    extra("Mounted route tree"),
    built("Route list via MCP"),
    built("remix routes"),
    extra("Matches and params"),
  ],
  ["Review earlier states", extra("Recorded snapshots"), missing, missing, custom("Record snapshots")],
  ["Custom DevTools panels", missing, missing, missing, extra("Plugin API")],
  [
    "Coding agent guidance",
    built("Guides and skills"),
    built("Versioned docs"),
    built("Remix skill"),
    built("Start skills"),
  ],
  ["Runtime MCP endpoint", extra("/__adeptus/mcp"), built("/_next/mcp"), missing, missing],
  ["Browser WebMCP", extra("Four read-only tools"), missing, missing, custom("Register callbacks")],
]

const tools: Columns = ["Adeptus MCP", "Next.js MCP", "Chrome DevTools MCP", "TanStack WebMCP"]
const inspection: Feature[] = [
  [
    "Inspect live state",
    built("Screen, routes and cache"),
    built("Page metadata and logs"),
    built("DOM and requests"),
    custom("Register tools"),
  ],
  [
    "Diagnose a slow page",
    built("Loader and commit times"),
    built("Request Insights (experimental)"),
    built("Performance trace"),
    custom("Expose timings"),
  ],
  [
    "Inspect hydration",
    built("Server data reuse"),
    built("Hydration errors"),
    built("Console errors"),
    custom("Expose events"),
  ],
  ["Compile a route on demand", missing, built("Turbopack"), missing, missing],
  ["Hold one load by cache key", built("Chaos Lab"), missing, missing, missing],
  ["Capture a screenshot", missing, extra("agent-browser CLI"), built("Page or element"), missing],
  ["Export a router recording to Vitest", built("In-memory replay"), missing, missing, missing],
]

function picker(el: El, columns: Columns) {
  return el(
    "label",
    { class: "matrix-picker" },
    "Compare " + columns[0] + " with",
    el("select", {}, ...columns.slice(1).map((name, i) => el("option", { value: String(i) }, name))),
  )
}

function matrix(el: El, title: string, columns: Columns, rows: Feature[]) {
  return el(
    "table",
    { "aria-label": title },
    el(
      "thead",
      {},
      el("tr", {}, el("th", { scope: "col" }, title), ...columns.map((name) => el("th", { scope: "col" }, name))),
    ),
    el(
      "tbody",
      {},
      ...rows.map(([feature, ...cells]) =>
        el(
          "tr",
          {},
          el("th", { scope: "row" }, feature),
          ...cells.map(({ kind, text }) =>
            el(
              "td",
              {},
              el(
                "div",
                {},
                el("span", { class: "support-mark", "data-kind": kind, "aria-hidden": "true" }, support[kind].symbol),
                el("span", {}, el("span", { class: "support-label" }, support[kind].label + " "), text),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

export function comparison(el: El) {
  return el(
    "section",
    { class: "story-section comparison", id: "compare" },
    el("h2", {}, "How does Adeptus compare?"),
    el(
      "p",
      {},
      "Compare how Adeptus, Next.js, Remix 3 and TanStack Start handle a click, reuse data and expose the running app to a coding agent.",
    ),
    el(
      "ul",
      { class: "support-key" },
      ...Object.entries(support).map(([kind, { symbol, label }]) =>
        el("li", {}, el("span", { class: "support-mark", "data-kind": kind, "aria-hidden": "true" }, symbol), label),
      ),
    ),
    el(
      "div",
      { class: "matrix" },
      picker(el, frameworks),
      matrix(el, "Routing and rendering", frameworks, navigation),
      matrix(el, "Data and storage", frameworks, data),
      matrix(el, "DevTools and AI", frameworks, devtools),
    ),
    el("h3", {}, "What can your agent check?"),
    el(
      "p",
      {},
      "With permission to edit files and run tests, an agent can work with all four stacks. Adeptus MCP also lets it pause a specific load, navigate away and export the recording to Vitest. The agent can add a Back assertion and rerun the test after each edit.",
    ),
    el("div", { class: "matrix" }, picker(el, tools), matrix(el, "Agent tools", tools, inspection)),
    el("a", { class: "learn", href: "/docs/comparison#scope" }, "Sources and comparison notes"),
  )
}
