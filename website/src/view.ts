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
    icon: "components",
    title: "One typed definition per page",
    href: "routes",
    body: "`Page.define` ties the URL, loader, actions and view together. TypeScript checks the links and data your agent passes around. Effect schemas validate incoming values.",
  },
  {
    icon: "cache",
    title: "A built-in data cache",
    href: "cache",
    body: "Queries describe how to read data. Adeptus shares compatible reads and tracks dependencies. Invalidate a query after a write to refresh the views that depend on it.",
  },
  {
    icon: "terminal",
    title: "DevTools your agent can use",
    href: "agents",
    body: "In a connected development tab, the agent can use MCP to navigate, inspect the cache and trace a slow load. After changing the code, it can run the same checks again.",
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
      el("p", { class: "premise" }, "“Let editors change an author’s name across every article.”"),
      el(
        "p",
        {},
        "An agent can build that form a dozen ways. If every page takes a different approach, you spend review after review explaining where to load data, what to cache and how to verify a save.",
      ),
      el(
        "p",
        {},
        "Adeptus is opinionated about how pages fit together. Its guides and skills ship with the version you install, so your agent starts each feature with the same conventions.",
      ),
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
    el("figcaption", {}, icon(el, "cache"), "Navigation time", el("code", {}, "Two recorded runs")),
    bar("With a simulated delay", total, 1200),
    bar("Delay removed", 90, 0),
    el("div", { class: "trace-key" }, el("span", {}, "Injected delay"), el("span", {}, "Remaining time")),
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
      el("h2", {}, "Where did the time go?"),
      el(
        "p",
        {},
        "TypeScript can tell your agent it passed the right data to a page. To find out why that page took a second to open, the agent can ask the running app.",
      ),
      el(
        "p",
        {},
        "In our Weather app, we used Chaos Lab to delay one loader. The MCP trace identified the city loader and attributed 1,200 ms to the rule. With the rule off, the next navigation took 90 ms.",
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
    "section",
    { class: "runtime-example", id: "navigation-demo" },
    el(
      "div",
      { class: "runtime-copy" },
      el("h2", {}, "Choose when the page changes"),
      el(
        "p",
        {},
        "For an article, keep the list usable until the story is ready. For a dashboard, open the new screen immediately and show its layout while the charts load.",
      ),
      el(
        "p",
        {},
        ...inline(
          el,
          'Adeptus uses the browser’s Navigation API where available. For a link click, the default `when-ready` waits for the page’s essential data and view before changing the URL and screen. Use `commit: "immediate"` to show a loading view while the data arrives.',
        ),
      ),
      el(
        "p",
        { class: "enhanced" },
        "Open C while B loads, then press Back. Switch modes and try again. This demo runs the router in memory.",
      ),
      el(
        "a",
        { class: "learn", href: articleHref("navigation") + "#choose-when-to-commit" },
        "Set the navigation policy",
        icon(el, "arrow"),
      ),
    ),
    el(
      "div",
      { class: "runtime-panel navigation-demo", ref: navigationDemo() },
      el(
        "div",
        { class: "demo-heading" },
        icon(el, "routes"),
        "When does a click become history?",
        el("code", {}, "A"),
      ),
      el(
        "fieldset",
        { class: "commit-policy enhanced" },
        el("legend", {}, "Navigation timing"),
        el(
          "label",
          {},
          el("input", { type: "radio", name: "commit", value: "when-ready", checked: true }),
          "When ready",
        ),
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
    ),
  )
}

const editorPrompt = `Build a small article editor with two articles by the same author and one by someone else. Let me edit an author’s name from an article and update every byline that uses it.

Use the installed Adeptus guides. Run the type checks and tests. After I rename the author, use Adeptus MCP to revisit all three articles. Check the bylines and show me which queries ran. If a byline is stale, fix it and repeat the check.`

function cacheExample(el: El) {
  const entries = [
    ["Open article", "Uses this author", "Refresh now"],
    ["Other cached articles", "Same author", "Refresh on next visit"],
    ["Other authors’ articles", "Unrelated", "Keep cached"],
  ]
  return el(
    "section",
    { class: "runtime-example", id: "query-dependencies" },
    el(
      "div",
      { class: "runtime-copy" },
      el("h2", {}, "Who updates the bylines?"),
      el(
        "p",
        {},
        "An editor corrects a name. The open article needs the new byline right away. The other articles can wait until the reader opens them.",
      ),
      el(
        "p",
        {},
        ...inline(
          el,
          "An article query reads the author with `Author.get({ id })`. Adeptus tracks that dependency. Have the save action invalidate just that author. The open article refreshes and other cached articles by the same author expire.",
        ),
      ),
      el("p", {}, "Your agent can then reopen each article through MCP, read its byline and check which queries ran."),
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
      el("figcaption", {}, icon(el, "components"), "After the author’s name changes"),
      el(
        "dl",
        {},
        ...entries.map(([name, reason, result]) =>
          el("div", {}, el("dt", {}, name, el("small", {}, reason)), el("dd", {}, result)),
        ),
      ),
      el(
        "details",
        {},
        el("summary", {}, "Try this with your agent"),
        el(
          "p",
          {},
          ...inline(
            el,
            "Start with a [new app](/docs/quick-start), [connect the DevTools MCP server](/docs/agents#mcp) and give your agent this task.",
          ),
        ),
        codeBlock(el, "Agent prompt", editorPrompt),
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
            "Adeptus gives your agent typed pages and a built-in data cache on top of TypeScript and Effect. With the DevTools MCP server, it can check each change in the running app.",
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
            el("a", { class: "button-secondary", href: "#runtime-mcp" }, icon(el, "terminal"), "See the MCP trace"),
          ),
        ),
      ),
      el(
        "div",
        { class: "home-content" },
        howItWorks(el),
        cacheExample(el),
        traceExample(el),
        historyExample(el),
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
