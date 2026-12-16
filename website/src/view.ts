import type { Page } from "@adeptus/core/web"
import type { Child } from "@adeptus/core/renderer/template"
import { groups, type Article } from "./article-model"
import trailSource from "./trail.ts?raw"
import { apiHref, articleHref, articleIndex } from "./paths"
import { copyPage } from "./clipboard"
import { markdown } from "./markdown"

export type El = Page.TemplateUI["el"]

const groupIcons = {
  "Getting started": "book",
  Architecture: "components",
  Routing: "routes",
  "Data and forms": "data",
  "User interface": "ui",
  "Server and HTTP": "server",
  Development: "terminal",
  Reference: "api",
}

export function icon(el: El, name: string) {
  return el("span", { class: "icon", style: `--icon:url('/icons.svg#${name}')`, "aria-hidden": "true" })
}

function searchTrigger(el: El) {
  return el(
    "button",
    {
      type: "button",
      class: "search-trigger enhanced",
      "data-search-open": true,
      "aria-label": "Search docs",
      "aria-haspopup": "dialog",
    },
    icon(el, "search"),
    el("span", { class: "search-label" }, "Search docs…"),
    el(
      "kbd",
      { "aria-hidden": "true" },
      el("span", { class: "shortcut-mac" }, "⌘"),
      el("span", { class: "shortcut-ctrl" }, "Ctrl"),
      " K",
    ),
  )
}

function navigation(el: El, current: string) {
  const activeGroup = articleIndex.find((article) => article.slug === current)?.group ?? groups[0]
  return el(
    "nav",
    { class: "sidebar-nav", "aria-label": "Documentation pages" },
    ...groups.map((group) =>
      el(
        "details",
        { class: "nav-group", open: group === activeGroup ? true : undefined },
        el("summary", {}, icon(el, groupIcons[group]), group, icon(el, "chevron")),
        el(
          "div",
          { class: "group-links" },
          ...articleIndex
            .filter((article) => article.group === group)
            .map(({ slug, title }) =>
              el(
                "a",
                {
                  class: "side-link",
                  href: articleHref(slug),
                  "aria-current": current === slug ? "page" : undefined,
                },
                title,
              ),
            ),
        ),
      ),
    ),
    el(
      "div",
      { class: "sidebar-footer" },
      el(
        "a",
        { class: "side-utility", href: apiHref(), "aria-current": current === "api" ? "page" : undefined },
        "API reference",
      ),
      el(
        "a",
        {
          class: "side-utility",
          href: articleHref("examples"),
          "aria-current": current === "examples" ? "page" : undefined,
        },
        "Examples",
      ),
      el(
        "a",
        { class: "side-utility external", href: "https://effect.website/docs/" },
        "Effect docs",
        icon(el, "external"),
      ),
    ),
    el("a", { class: "mobile-effect-link", href: "https://effect.website/docs/" }, "Effect docs", icon(el, "external")),
  )
}

function header(el: El, current: string) {
  return el(
    "header",
    { class: "masthead" },
    el(
      "div",
      { class: "brand" },
      el(
        "a",
        { class: "wordmark", href: "/", "aria-label": "Adeptus overview" },
        el("img", { src: "/adeptus.svg", alt: "Adeptus", width: 144, height: 40 }),
      ),
      ...(current === "overview" ? [] : [el("span", { class: "version" }, "v0.2.0")]),
    ),
    el(
      "nav",
      { class: "top-nav", "aria-label": "Main" },
      el(
        "a",
        {
          href: articleHref("introduction"),
          class: ["overview", "examples", "api"].includes(current) ? "" : "selected",
        },
        "Documentation",
      ),
      el("a", { href: apiHref(), class: current === "api" ? "selected" : "" }, "API reference"),
      el("a", { href: articleHref("examples"), class: current === "examples" ? "selected" : "" }, "Examples"),
    ),
    el(
      "div",
      { class: "header-tools" },
      searchTrigger(el),
      ...(current === "overview"
        ? []
        : [
            el(
              "a",
              { class: "effect-link", href: "https://effect.website/docs/" },
              "Effect docs",
              icon(el, "external"),
            ),
          ]),
      el(
        "button",
        {
          type: "button",
          class: "theme-trigger enhanced",
          "data-theme-toggle": true,
          "aria-label": "Toggle color theme",
          title: "Toggle color theme",
        },
        el("span", { class: "moon" }, icon(el, "moon")),
        el("span", { class: "sun" }, icon(el, "sun")),
      ),
      el(
        "details",
        { class: "mobile-nav" },
        el("summary", { "aria-label": "Documentation menu" }, icon(el, "menu")),
        navigation(el, current),
      ),
    ),
  )
}

function searchDialog(el: El) {
  return el(
    "dialog",
    { id: "doc-search", "aria-label": "Search documentation" },
    el(
      "div",
      { class: "search-row" },
      icon(el, "search"),
      el("input", {
        type: "text",
        role: "searchbox",
        id: "search-input",
        "aria-label": "Search documentation",
        placeholder: "Search documentation…",
        autocomplete: "off",
        spellcheck: false,
      }),
      el(
        "button",
        { type: "button", class: "close-search", "aria-label": "Close search", "data-search-close": true },
        el("kbd", { "aria-hidden": "true" }, "ESC"),
      ),
    ),
    el("p", { class: "search-status", role: "status" }),
    el("div", { class: "search-results", role: "listbox", "aria-label": "Search results" }),
    el(
      "div",
      { class: "search-footer", "aria-hidden": "true" },
      el("span", {}, el("kbd", {}, "↑"), el("kbd", {}, "↓"), " Navigate"),
      el("span", {}, el("kbd", {}, "↵"), " Open"),
      el("span", {}, el("kbd", {}, "ESC"), " Close"),
    ),
  )
}

export function shell(el: El, slug: string, ...content: Child[]) {
  return el(
    "div",
    { class: "docs-shell" },
    el("a", { class: "skip-link", href: "#content" }, "Skip to content"),
    header(el, slug),
    el(
      "div",
      { class: "workspace" },
      el("aside", { class: "sidebar" }, searchTrigger(el), navigation(el, slug)),
      el("main", { id: "content", tabindex: -1, class: "page-wrap" }, ...content),
    ),
    searchDialog(el),
  )
}

export function inline(el: El, text: string): Child[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\((?:https:\/\/|\/)[^)\s]+\))/u).map((part) => {
    if (part.startsWith("`") && part.endsWith("`")) return el("code", {}, part.slice(1, -1))
    if (part.startsWith("**") && part.endsWith("**")) return el("strong", {}, part.slice(2, -2))
    if (part.startsWith("*") && part.endsWith("*")) return el("em", {}, part.slice(1, -1))
    const link = /^\[([^\]]+)\]\(((?:https:\/\/|\/)[^)\s]+)\)$/u.exec(part)
    if (!link) return part
    const [, label, href] = link
    return el("a", { href, download: href.startsWith("/downloads/") ? "" : undefined }, label)
  })
}

function codeTokens(el: El, code: string) {
  // Keep the original whitespace and token text so copying produces the source verbatim.
  const pattern =
    /(\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`\n]*`|\b(?:export|import|from|const|let|class|extends|return|yield|function|async|await|new|type|interface|true|false)\b|\b[A-Z][a-zA-Z0-9]*\b)/g
  return code.split(pattern).map((part, index) => {
    if (index % 2 === 0) return part
    const color = part.startsWith("//")
      ? "comment"
      : /^["'`]/.test(part)
        ? "string"
        : /^[A-Z]/.test(part)
          ? "type"
          : "keyword"
    return el("span", { class: `token-${color}` }, part)
  })
}

export function codeBlock(el: El, file: string, code: string) {
  return el(
    "div",
    { class: "code-block" },
    el(
      "div",
      { class: "code-header" },
      el("span", { class: "filename" }, icon(el, "terminal"), file),
      el(
        "button",
        { type: "button", class: "copy enhanced", "data-copy": true, "aria-label": `Copy ${file}` },
        icon(el, "copy"),
        el("span", { "aria-live": "polite" }, "Copy"),
      ),
    ),
    el(
      "pre",
      { tabindex: 0, "aria-label": file },
      el(
        "span",
        { class: "line-numbers", "aria-hidden": "true" },
        code
          .split("\n")
          .map((_, i) => i + 1)
          .join("\n"),
      ),
      el("code", {}, ...codeTokens(el, code)),
    ),
  )
}

function trailControls(el: El) {
  return el(
    "div",
    { class: "trail-controls enhanced" },
    el("label", { for: "trail-url" }, "URL path"),
    el("input", {
      type: "text",
      id: "trail-url",
      value: "/trails/Calima?view=map",
      spellcheck: false,
      autocomplete: "off",
    }),
    el(
      "div",
      { class: "samples" },
      ...[
        ["Map", "/trails/Calima?view=map"],
        ["Notes", "/trails/Tatacoa?view=notes"],
        ["Invalid", "/trails/Calima?view=list"],
        ["No match", "/places/Calima"],
      ].map(([label, path]) => el("button", { type: "button", "data-trail": path }, label)),
    ),
    el("output", { for: "trail-url", id: "trail-result", "aria-live": "polite" }),
  )
}

const collections = [
  { title: "Getting started", icon: "book", links: ["introduction", "quick-start", "screen-first"] },
  { title: "Core architecture", icon: "components", links: ["navigation-drivers", "routes", "transitions"] },
  { title: "Data & production", icon: "launch", links: ["data-loading", "server-rendering", "devtools"] },
]

const agentLoop = [
  {
    step: "01",
    title: "Declare",
    body: "Describe routes, schemas, queries, and `provides` layers once in plain TypeScript.",
  },
  {
    step: "02",
    title: "Compile",
    body: "`tsc --noEmit` catches broken params, missing services, and client/server leaks immediately.",
  },
  {
    step: "03",
    title: "Test in memory",
    body: "`layerMemory` + `TestClock` verify navigation, interruption, and rollbacks in milliseconds, without a DOM.",
  },
  {
    step: "04",
    title: "Inspect live via MCP",
    body: "`/__adeptus/mcp` reads live traces, hydration reports, bottlenecks, and Chaos Lab rules.",
  },
]

const pillars = [
  {
    icon: "ui",
    title: "Screen-first state machine",
    href: "screen-first",
    body: 'Models the entire screen (`Ready`, `Loading`, `Failed`, `Invalid`, `NotFound`). `when-ready` commits and `onLoadError: "origin"` eliminate half-rendered pages and spinner flicker.',
  },
  {
    icon: "routes",
    title: "Navigation API & in-memory",
    href: "navigation-drivers",
    body: "Runs on `window.navigation`, with the browser's own precommit where it has one and Stop interrupting the pending navigation. Swaps to `layerMemory` for SSR, deterministic tests, and embedded hosts.",
  },
  {
    icon: "components",
    title: "Effect-native lifetimes",
    href: "services",
    body: "Reference-counted `provides` layers (`RcMap`) keep shared layouts mounted, while `Page.ref` isolates browser-only `ClientNeeds` from the server at compile time.",
  },
  {
    icon: "cache",
    title: "Query graph & RFC 9111 cache",
    href: "cache",
    body: "`Query.get()` tracks dependencies, propagates `no-store`, and clamps lifetimes automatically, paired with CSRF-checked forms and per-`RunId` concurrent rollbacks.",
  },
  {
    icon: "launch",
    title: "Outlet-scoped View Transitions",
    href: "transitions",
    body: "Built-in `Motion` presets animate only `[data-router-outlet]` while layouts stay still, with shared-element flight (`data-router-flight`) and 50+ `@adeptus/ui` primitives.",
  },
  {
    icon: "terminal",
    title: "Real runtime MCP & Replay",
    href: "devtools",
    body: "`/__adeptus/mcp` inspects live tabs, causal operation chains, and hydration. `Replay.toVitest` exports any recorded session into a runnable test.",
  },
]

const mcpExample = `// Streamable HTTP on the Vite dev server: /__adeptus/mcp
list_tabs()                          // one tab: later calls pick it
navigate({ href: "/projects/atlas" }) // waits for the navigation to end
get_trace({ view: "summary" })        // navigations, counts, failures
get_bottleneck()                      // critical path of that navigation
get_chain({ operationId, origin: "client" }) // an event's causes
set_chaos_rule({ match: "projects/Notes", delayMillis: 1200 })
get_console({ level: "error" })
export_vitest()                       // a replay test for test/`

export function overview(el: El) {
  return el(
    "div",
    { class: "landing" },
    el("a", { class: "skip-link", href: "#content" }, "Skip to content"),
    header(el, "overview"),
    el(
      "main",
      { id: "content", tabindex: -1 },
      el(
        "section",
        { class: "hero" },
        el("img", {
          class: "hero-art",
          src: "/observatory.webp",
          alt: "",
          width: 1774,
          height: 887,
          fetchpriority: "high",
        }),
        el(
          "div",
          { class: "hero-copy" },
          el(
            "div",
            { class: "hero-label" },
            el("span", {}, "Adeptus"),
            "v0.2.0",
            el("a", { href: "https://github.com/adeptus-org/adeptus" }, "GitHub", icon(el, "external")),
          ),
          el(
            "h1",
            { tabindex: -1, "data-router-focus": true },
            "Full-stack apps",
            " ",
            el("br", {}),
            el("em", {}, "built with Effect."),
          ),
          el(
            "p",
            {},
            "Define a page’s URL, data and view together in TypeScript. Stream HTML from the server, test navigation in memory and let your agent inspect the running app through MCP.",
          ),
          el(
            "div",
            { class: "install-command" },
            el("code", {}, "npm create adeptus@latest"),
            el(
              "button",
              { type: "button", class: "enhanced", "data-copy": true, "aria-label": "Copy install command" },
              icon(el, "copy"),
              el("span", { "aria-live": "polite" }, "Copy"),
            ),
          ),
          el(
            "div",
            { class: "hero-actions" },
            el("a", { class: "button-primary", href: articleHref("quick-start") }, "Get started", icon(el, "arrow")),
            el("a", { class: "button-secondary", href: "#try" }, icon(el, "terminal"), "Try a route"),
          ),
        ),
      ),
      el(
        "div",
        { class: "home-content" },
        el(
          "nav",
          { class: "collections", "aria-label": "Featured guides" },
          ...collections.map(({ title, icon: symbol, links }) =>
            el(
              "section",
              {},
              el("h2", {}, icon(el, symbol), title),
              ...links.map((slug) =>
                el(
                  "a",
                  { href: articleHref(slug) },
                  articleIndex.find((a) => a.slug === slug)!.title,
                  icon(el, "arrow"),
                ),
              ),
            ),
          ),
        ),
        el(
          "section",
          { class: "story-section", id: "why-ai" },
          el("div", { class: "section-eyebrow" }, "Built for the AI era"),
          el(
            "div",
            { class: "story-intro" },
            el("h2", {}, "Why agents write better apps with Adeptus"),
            el(
              "p",
              {},
              ...inline(
                el,
                "Most frameworks leave agents guessing through `useEffect` race conditions, mocked DOMs, and static documentation proxies. Adeptus closes the entire loop, from strict compile-time contracts to millisecond in-memory tests and live runtime inspection.",
              ),
            ),
          ),
          el(
            "ol",
            { class: "agent-loop" },
            ...agentLoop.map(({ step, title, body }) =>
              el(
                "li",
                {},
                el("span", { class: "loop-step" }, step),
                el("h3", {}, title),
                el("p", {}, ...inline(el, body)),
              ),
            ),
          ),
          el(
            "div",
            { class: "pillars-grid" },
            ...pillars.map(({ icon: symbol, title, href, body }) =>
              el(
                "a",
                { class: "pillar-card", href: articleHref(href) },
                el(
                  "div",
                  { class: "pillar-head" },
                  icon(el, symbol),
                  el("h3", {}, title),
                  el("span", { class: "pillar-arrow", "aria-hidden": "true" }, icon(el, "arrow")),
                ),
                el("p", {}, ...inline(el, body)),
              ),
            ),
          ),
        ),
        el(
          "section",
          { class: "mcp-spotlight", id: "runtime-mcp" },
          el(
            "div",
            { class: "mcp-copy" },
            el("div", { class: "section-eyebrow" }, "Live runtime MCP"),
            el("h2", {}, "An MCP that actually knows your app"),
            el(
              "p",
              {},
              ...inline(
                el,
                "A documentation MCP knows the framework. The DevTools MCP knows your running app: `@adeptus/devtools/vite` serves it on the dev server at `/__adeptus/mcp`, wired into the router’s own `Journal`, `Inspector`, and `RouterChaos`.",
              ),
            ),
            el(
              "p",
              {},
              ...inline(
                el,
                "An agent building your app can open a route, inspect every active layout and query, pull the critical-path bottleneck of the last navigation, verify SSR hydration reports, inject artificial delays or failures in Chaos Lab, and export any recorded session straight into Vitest via `Replay.toVitest`.",
              ),
            ),
            el("a", { class: "learn", href: articleHref("agents") }, "Connect your agent", icon(el, "arrow")),
          ),
          codeBlock(el, "/__adeptus/mcp", mcpExample),
        ),
        el(
          "section",
          { class: "route-demo", id: "try" },
          el(
            "div",
            { class: "demo-controls" },
            el("h2", {}, "Try a route"),
            el(
              "p",
              { class: "enhanced" },
              "Edit the address to see how ",
              el("code", {}, "tree.match"),
              " decodes a path and its search parameters. Try a different trail name or switch the view.",
            ),
            trailControls(el),
            el("a", { class: "learn", href: articleHref("routes") }, "Read the routing guide", icon(el, "arrow")),
          ),
          codeBlock(el, "trail.ts", trailSource.trim()),
        ),
        el(
          "footer",
          {},
          el("a", { href: "/" }, el("img", { src: "/mark.svg", width: 30, height: 30, alt: "" }), "Adeptus"),
          el("a", { href: articleHref("examples") + "#docs" }, "Built with Adeptus", icon(el, "arrow")),
        ),
      ),
    ),
    searchDialog(el),
  )
}

const calloutIcons = {
  note: "info",
  tip: "lightbulb",
  warning: "alert",
} as const

function calloutBlock(el: El, kind: keyof typeof calloutIcons, text: string) {
  return el(
    "aside",
    { class: `callout callout-${kind}` },
    el("span", { class: "callout-badge", "aria-hidden": "true" }, icon(el, calloutIcons[kind])),
    el("div", { class: "callout-body" }, el("p", {}, ...inline(el, text))),
  )
}

function tableBlock(el: El, table: NonNullable<Article["sections"][number]["table"]>) {
  return el(
    "div",
    { class: "table-wrap" },
    el(
      "table",
      { class: "ref-table" },
      ...(table.headers
        ? [el("thead", {}, el("tr", {}, el("th", {}, table.headers[0]), el("th", {}, table.headers[1])))]
        : []),
      el(
        "tbody",
        {},
        ...table.rows.map(([col1, col2]) =>
          el("tr", {}, el("td", {}, ...inline(el, col1)), el("td", {}, ...inline(el, col2))),
        ),
      ),
    ),
  )
}

function sectionView(el: El, section: Article["sections"][number]) {
  const { id, title, body, code, file, note, callout, table, list, demo, subsection } = section
  return el(
    "section",
    { id, class: subsection ? "doc-section subsection" : "doc-section" },
    el(subsection ? "h3" : "h2", {}, el("a", { href: `#${id}` }, title)),
    ...body.split(/\n\s*\n/).map((paragraph) => el("p", {}, ...inline(el, paragraph))),
    ...(list ? [el("ul", { class: "doc-list" }, ...list.map((item) => el("li", {}, ...inline(el, item))))] : []),
    ...(table ? [tableBlock(el, table)] : []),
    ...(code ? [codeBlock(el, file ?? "TypeScript", code)] : []),
    ...(demo === "route" ? [trailControls(el)] : []),
    ...(callout ? [calloutBlock(el, callout.kind, callout.body)] : []),
    ...(note ? [calloutBlock(el, "note", note)] : []),
  )
}

export function articlePage(el: El, article: Article) {
  const index = articleIndex.findIndex((item) => item.slug === article.slug)
  const previous = articleIndex[index - 1]
  const next = articleIndex[index + 1]
  const sectionLinks = () =>
    article.sections.map(({ id, title, subsection }) =>
      el("a", { href: `#${id}`, class: subsection ? "nested" : undefined }, title),
    )
  return shell(
    el,
    article.slug,
    el(
      "div",
      { class: "article-layout" },
      el(
        "article",
        { class: "article" },
        el(
          "header",
          { class: "article-header" },
          el("span", { class: "article-group" }, article.group),
          el("h1", { tabindex: -1, "data-router-focus": true }, article.title),
          el("p", { class: "lead" }, ...inline(el, article.summary)),
        ),
        el(
          "details",
          { class: "toc-mobile" },
          el("summary", {}, "On this page", icon(el, "down")),
          el("nav", { "aria-label": "Article sections" }, ...sectionLinks()),
        ),
        ...article.sections.map((section) => sectionView(el, section)),
        el(
          "nav",
          { class: "pager", "aria-label": "Adjacent pages" },
          el(
            "a",
            { href: previous ? articleHref(previous.slug) : "/" },
            el("small", {}, "Previous"),
            el("strong", {}, previous?.title ?? "Overview"),
          ),
          ...(next
            ? [
                el(
                  "a",
                  { href: articleHref(next.slug) },
                  el("small", {}, "Next"),
                  el("strong", {}, next.title, icon(el, "arrow")),
                ),
              ]
            : []),
        ),
      ),
      el(
        "aside",
        { class: "toc" },
        el(
          "button",
          {
            type: "button",
            class: "copy-page enhanced",
            on: {
              click: (event) => {
                void copyPage(event.currentTarget, markdown(article, location.origin))
              },
            },
            title: "Copy as Markdown",
            "aria-label": "Copy as Markdown",
          },
          icon(el, "copy"),
          el("span", { "aria-live": "polite" }, "Copy as markdown"),
        ),
        el("nav", { "aria-label": "On this page" }, el("h2", {}, "On this page"), ...sectionLinks()),
      ),
    ),
  )
}

export function notFound(el: El) {
  return shell(
    el,
    "not-found",
    el(
      "section",
      { class: "missing" },
      el("div", { class: "article-group" }, "404"),
      el("h1", { tabindex: -1, "data-router-focus": true }, "Page not found"),
      el("p", {}, "This address doesn’t match a documentation page."),
      el("a", { class: "button-primary", href: "/" }, "Back to overview", icon(el, "arrow")),
    ),
  )
}
