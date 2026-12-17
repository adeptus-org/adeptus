import { version } from "./version"
import type { Page } from "@adeptus/core/web"
import type { Child } from "@adeptus/core/renderer/template"
import { groups, type Article } from "./article-model"
import { comparison } from "./comparison"
import { navigationDemo } from "./navigation-demo"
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
    ...(current === "overview" ? [githubLink(el, "mobile-effect-link")] : []),
    el("a", { class: "mobile-effect-link", href: "https://effect.website/docs/" }, "Effect docs", icon(el, "external")),
  )
}

function githubLink(el: El, className: string) {
  return el("a", { class: className, href: "https://github.com/adeptus-org/adeptus" }, "GitHub", icon(el, "external"))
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
      el("span", { class: "version" }, `v${version}`),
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
      current === "overview"
        ? githubLink(el, "effect-link")
        : el("a", { class: "effect-link", href: "https://effect.website/docs/" }, "Effect docs", icon(el, "external")),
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
    if (part.startsWith("**") && part.endsWith("**")) return el("strong", {}, ...inline(el, part.slice(2, -2)))
    if (part.startsWith("*") && part.endsWith("*")) return el("em", {}, ...inline(el, part.slice(1, -1)))
    const link = /^\[([^\]]+)\]\(((?:https:\/\/|\/)[^)\s]+)\)$/u.exec(part)
    if (!link) return part
    const [, label, href] = link
    return el("a", { href, download: href.startsWith("/downloads/") ? "" : undefined }, ...inline(el, label))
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
  { title: "Build your first page", icon: "book", links: ["quick-start", "routes", "server-rendering"] },
  { title: "Follow a click", icon: "routes", links: ["navigation-drivers", "services", "transitions"] },
  { title: "Check your work", icon: "terminal", links: ["agents", "devtools", "testing"] },
]

const principles = [
  {
    icon: "routes",
    title: "Typed from URL to view",
    href: "routes",
    body: "Effect schemas validate route parameters and form input at runtime. TypeScript checks the links you build and infers `page.data` from the loader.",
  },
  {
    icon: "components",
    title: "Loaders and actions run on Effect",
    href: "services",
    body: "Each Effect declares what it returns, how it can fail and which services it needs. Supply a live service on the server and a test implementation in memory.",
  },
  {
    icon: "navigation",
    title: "Navigation timing per route",
    href: "navigation",
    body: "By default, a link keeps the current page usable until the next view and its essential data are ready. A route can also open immediately and show a loading state.",
  },
]

function howItWorks(el: El) {
  return el(
    "section",
    { class: "runtime-example", id: "why-ai" },
    el(
      "div",
      { class: "runtime-copy" },
      el("h2", {}, "How Adeptus works"),
      el(
        "p",
        {},
        ...inline(
          el,
          "A page defines its URL, data, actions and view together in `Page.define`. Change the result of a query and TypeScript points your agent to the views that still expect the old shape.",
        ),
      ),
      el(
        "p",
        {},
        "The starter includes guides for the installed version. Your agent can follow them to build a page, run its tests and inspect the result in DevTools.",
      ),
      el("a", { class: "learn", href: "#runtime-mcp" }, "See the MCP trace", icon(el, "arrow")),
      el("a", { class: "learn", href: "#compare" }, "Compare frameworks", icon(el, "arrow")),
    ),
    el(
      "ul",
      { class: "principle-list", "aria-label": "Design principles" },
      ...principles.map(({ icon: symbol, title, href, body }) =>
        el(
          "li",
          {},
          icon(el, symbol),
          el(
            "div",
            {},
            el("h3", {}, el("a", { href: articleHref(href) }, title, icon(el, "arrow"))),
            el("p", {}, ...inline(el, body)),
          ),
        ),
      ),
    ),
  )
}

// Rounded navigation times from the two local Weather runs described in the agent guide.
function navigationTrace(el: El) {
  const total = 1260
  const bar = (label: string, duration: number, delay: number) =>
    el(
      "div",
      { class: "trace-row" },
      el("div", {}, label, el("strong", {}, duration.toLocaleString("en-US"), " ms")),
      el(
        "div",
        { class: "trace-track", "aria-hidden": "true" },
        el("span", { style: `width:${(100 * delay) / total}%` }),
        el("span", { style: `width:${(100 * (duration - delay)) / total}%` }),
      ),
    )
  return el(
    "figure",
    { class: "runtime-panel" },
    el("figcaption", {}, icon(el, "terminal"), "Time from click to commit", el("code", {}, "Two local runs")),
    bar("Chaos Lab delay on", total, 1200),
    bar("Delay off", 90, 0),
    el("div", { class: "trace-key" }, el("span", {}, "Injected delay"), el("span", {}, "Remaining time")),
    el(
      "p",
      {},
      ...inline(
        el,
        "The `weather-city` loader ran for 1,219 ms. Its trace shows that a Chaos Lab rule added 1,200 ms of that time. With the rule cleared, the same trip took 90 ms in a fresh tab.",
      ),
    ),
    el(
      "details",
      {},
      el("summary", {}, "Inspect the MCP trace"),
      el("p", {}, "Selected fields from the delayed navigation, in milliseconds."),
      el(
        "pre",
        {},
        el(
          "code",
          {},
          `get_bottleneck
  totalMs           1260
  bottleneck.millis 1218.7

get_trace · LoaderEnded
  millis            1218.7
  outcome           success
  simulatedMillis   1200.3`,
        ),
      ),
    ),
  )
}

function traceExample(el: El) {
  return el(
    "section",
    { class: "runtime-example", id: "runtime-mcp" },
    el(
      "div",
      { class: "runtime-copy" },
      el("h2", {}, "Trace a click through the app"),
      el(
        "p",
        {},
        "The app starter includes DevTools. Its timeline shows which link started a navigation, which reads hit the cache, how long each loader ran and when the page changed.",
      ),
      el(
        "p",
        {},
        "Connect your agent to the DevTools MCP server and it can inspect the same events. Ask it to find the slowest step, explain the delay and repeat the navigation to check its answer.",
      ),
      el(
        "p",
        {},
        "We tried this in the Weather demo with a deliberate delay and offline data. Both runs used the same route.",
      ),
      el(
        "a",
        { class: "learn", href: articleHref("agents") + "#weather-trace" },
        "Reproduce this with your agent",
        icon(el, "arrow"),
      ),
    ),
    navigationTrace(el),
  )
}

function historyExample(el: El) {
  return el(
    "div",
    { class: "runtime-panel navigation-demo", ref: navigationDemo() },
    el("div", { class: "demo-heading" }, icon(el, "routes"), "When does a click become history?", el("code", {}, "A")),
    el(
      "fieldset",
      { class: "commit-policy enhanced" },
      el("legend", {}, "Navigation timing"),
      el("label", {}, el("input", { type: "radio", name: "commit", value: "when-ready", checked: true }), "When ready"),
      el("label", {}, el("input", { type: "radio", name: "commit", value: "immediate" }), "Immediate"),
    ),
    el(
      "div",
      { class: "history-map", "aria-hidden": "true" },
      ...["A", "B", "C"].map((letter, i) =>
        el(
          "div",
          { "data-page": letter, "data-state": ["current", "pending", "next"][i] },
          el("span", {}, letter),
          el("small", {}, ["On screen", "Loading", "Next"][i]),
        ),
      ),
    ),
    el("p", { role: "status" }, "A stays on screen while B loads. If C opens first, Back goes straight to A."),
    el(
      "div",
      { class: "demo-actions enhanced" },
      el("button", { type: "button", hidden: true }, "Open C now"),
      el("button", { type: "button", hidden: true }, "Wait for B, then open C"),
      el("button", { type: "button", hidden: true }, "Back"),
      el("button", { type: "button", hidden: true }, "Try again"),
    ),
  )
}

function cacheExample(el: El) {
  const entries = [
    ["On this page", "The view reads the changed data", "Refresh now"],
    ["In another cached page", "Its query depends on the same data", "Refresh on next visit"],
    ["In an unrelated query", "Its inputs are unchanged", "Keep cached"],
  ]
  return el(
    "section",
    { class: "runtime-example", id: "query-dependencies" },
    el(
      "div",
      { class: "runtime-copy" },
      el("h2", {}, "A built-in cache that tracks dependencies"),
      el(
        "p",
        {},
        "When two parts of a page request the same data, Adeptus can share the work. If one query reads another, the cache remembers the connection.",
      ),
      el(
        "p",
        {},
        "After a save, your action can invalidate just the entry it changed. Adeptus follows those connections to find the other results that depend on it. Your agent doesn’t need to maintain a list of pages to refresh.",
      ),
      el(
        "a",
        { class: "learn", href: articleHref("cache") + "#invalidate-an-entry" },
        "See how invalidation works",
        icon(el, "arrow"),
      ),
    ),
    el(
      "figure",
      { class: "runtime-panel dependencies" },
      el("figcaption", {}, icon(el, "cache"), "After an action invalidates one entry"),
      el(
        "dl",
        {},
        ...entries.map(([name, reason, result]) =>
          el("div", {}, el("dt", {}, name, el("small", {}, reason)), el("dd", {}, result)),
        ),
      ),
    ),
  )
}

const starterPrompt = `Create my first full-stack Adeptus app in a new folder. Run npm create --yes adeptus@latest my-app -- --template app, then cd my-app and run npm install. Read the generated AGENTS.md and follow the installed guides.

Build a page where I can list, create, edit and delete items. Use a typed route, a cached query, form actions and local sample data. Test that the page shows the new value after a save.

Run npm run typecheck and npm test. Start the app with npm run dev and give me the local URL. If Adeptus MCP is connected, verify the save in a browser tab and show me which queries ran. Tell me what you verified and what you couldn’t check.`

function agentPrompt(el: El) {
  return el(
    "section",
    { id: "agent-prompt", class: "runtime-example", tabindex: -1, "aria-labelledby": "prompt-title" },
    el(
      "div",
      { class: "runtime-copy" },
      el("h2", { id: "prompt-title" }, "Get started"),
      el(
        "p",
        {},
        "Paste this prompt into your coding agent to create your first Adeptus app, run its tests and open it locally.",
      ),
      el("a", { class: "learn", href: articleHref("quick-start") }, "Follow the quick start", icon(el, "arrow")),
    ),
    el(
      "div",
      { class: "code-block" },
      el(
        "div",
        { class: "code-header" },
        el("span", { class: "filename" }, icon(el, "terminal"), "Agent prompt"),
        el(
          "button",
          { type: "button", class: "copy enhanced", "data-copy": true, "aria-label": "Copy agent prompt" },
          icon(el, "copy"),
          el("span", { "aria-live": "polite" }, "Copy"),
        ),
      ),
      el("pre", { tabindex: 0, "aria-label": "Agent prompt" }, el("code", {}, starterPrompt)),
    ),
  )
}

function getStarted(el: El) {
  return el(
    "div",
    { class: "get-started" },
    el(
      "div",
      { class: "agent-start" },
      el("a", { class: "button-primary", href: "#agent-prompt" }, "Start with an agent", icon(el, "down")),
      el("a", { class: "quick-start", href: articleHref("quick-start") }, "Quick start", icon(el, "arrow")),
    ),
    el(
      "div",
      { class: "install-command" },
      el("code", {}, "npm create adeptus@latest"),
      el(
        "button",
        {
          type: "button",
          class: "enhanced",
          "data-copy": true,
          "aria-label": "Copy install command",
          "data-copy-label": "",
        },
        icon(el, "copy"),
        el("span", { "aria-live": "polite" }, ""),
      ),
    ),
  )
}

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
            "h1",
            { tabindex: -1, "data-router-focus": true },
            "A full-stack framework",
            " ",
            el("br", {}),
            el("em", {}, "built for agents."),
          ),
          el(
            "p",
            {},
            "Adeptus carries types from the URL to the UI with TypeScript and Effect. Your agent can trace a click, inspect the built-in cache and verify a fix through the DevTools MCP server.",
          ),
          getStarted(el),
        ),
      ),
      el(
        "div",
        { class: "home-content" },
        howItWorks(el),
        cacheExample(el),
        traceExample(el),
        agentPrompt(el),
        comparison(el),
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
    ...(demo === "history" ? [historyExample(el)] : []),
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
