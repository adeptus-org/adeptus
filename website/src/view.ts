import { Effect, Match } from "effect"
import { version } from "./version"
import { hero } from "./hero"
import { Page } from "@adeptus/core/web"
import type { Child } from "@adeptus/core/renderer/template"
import { Button } from "@adeptus/ui/button"
import { Collapsible } from "@adeptus/ui/collapsible"
import { Input } from "@adeptus/ui/input"
import { groups, type Article } from "./article-model"
import { comparison } from "./comparison"
import { NavigationDemo } from "./navigation-demo"
import { apiHref, articleHref, articleIndex } from "./paths"
import { CodeBlock, CopyPage, InstallCommand } from "./clipboard"
import { markdown } from "./markdown"
import { dropdown } from "./disclosure"
import { MobileToc, outlineObserver, outlineSection, Toc, type OutlineLink } from "./outline"
import { Preferences } from "./preferences"
import { SearchDialog, SearchTrigger } from "./search"
import { tree } from "./trail"

export type El = Page.TemplateUI["el"]
export type UI = Page.TemplateUI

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

/** The guides by group, each group a disclosure that opens on the reader's guide. The
 * sidebar and the mobile menu each draw one, under the ids that `prefix` starts. */
const siteNavigation = (prefix: string) =>
  Page.component(
    {
      name: "SiteNavigation",
      // The groups the reader opened on the page `current` names; another page opens its own.
      state: () => ({
        current: "",
        open: [] as ReadonlyArray<string>,
        disclosures: groups.map((_, i) => Collapsible.local({ id: `${prefix}-group-${i}` })),
      }),
    },
    ({ current }: { readonly current: string }, _, ui) => {
      const { el } = ui
      const state = ui.state.value
      const activeGroup = articleIndex.find((article) => article.slug === current)?.group ?? groups[0]
      const opened = state.current === current ? state.open : [activeGroup]
      const toggle = (group: string, open: boolean) =>
        ui.state.update((s) => ({
          ...s,
          current,
          open: open ? [...opened, group] : opened.filter((other) => other !== group),
        }))
      return el(
        "nav",
        { class: "sidebar-nav", "aria-label": "Documentation pages" },
        ...groups.map((group, i) => {
          const disclosure = state.disclosures[i]
          return disclosure.render({ open: opened.includes(group), onOpenChange: (open) => toggle(group, open) }, () =>
            Collapsible.Root(
              ui,
              disclosure,
              { attrs: { class: "nav-group" } },
              Collapsible.Trigger(
                ui,
                disclosure,
                { attrs: { class: "nav-group-trigger" } },
                icon(el, groupIcons[group]),
                group,
                icon(el, "chevron"),
              ),
              Collapsible.Panel(
                ui,
                disclosure,
                { slotProps: { hiddenUntilFound: true }, attrs: { class: "group-links" } },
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
          )
        }),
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
        el(
          "a",
          { class: "mobile-effect-link", href: "https://effect.website/docs/" },
          "Effect docs",
          icon(el, "external"),
        ),
      )
    },
  )

const SidebarNavigation = siteNavigation("sidebar")
const MobileNavigation = siteNavigation("mobile")

/** The documentation menu of a narrow screen. */
const MobileNav = Page.component(
  { name: "MobileNav", state: () => ({ open: false, panel: Collapsible.local({ id: "mobile-nav" }) }) },
  ({ current }: { readonly current: string }, _, ui) =>
    dropdown(ui, {
      handle: ui.state.value.panel,
      open: ui.state.value.open,
      setOpen: (open) => ui.state.update((state) => ({ ...state, open })),
      class: "mobile-nav",
      label: "Documentation menu",
      trigger: [icon(ui.el, "menu")],
      panel: [MobileNavigation(ui, { current })],
    }),
)

/** Switches between the light and the dark theme, which every page's head draws. */
const ThemeToggle = Page.component(
  {
    name: "ThemeToggle",
    state: () => ({ toggle: Button.local({ id: "theme-toggle" }) }),
    uses: { preferences: Preferences },
  },
  (_: {}, { preferences }, ui) => {
    const { toggle } = ui.state.value
    return toggle.render({}, () =>
      Button.Root(
        ui,
        toggle,
        {
          attrs: {
            class: "theme-trigger enhanced",
            "aria-label": "Toggle color theme",
            title: "Toggle color theme",
            on: { click: () => preferences.toggleTheme },
          },
        },
        ui.el("span", { class: "moon" }, icon(ui.el, "moon")),
        ui.el("span", { class: "sun" }, icon(ui.el, "sun")),
      ),
    )
  },
)

function githubLink(el: El, className: string) {
  return el("a", { class: className, href: "https://github.com/adeptus-org/adeptus" }, "GitHub", icon(el, "external"))
}

function header(ui: UI, current: string) {
  const { el } = ui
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
      SearchTrigger(ui, { id: "search-header", shortcut: current === "overview" }),
      current === "overview"
        ? githubLink(el, "effect-link")
        : el("a", { class: "effect-link", href: "https://effect.website/docs/" }, "Effect docs", icon(el, "external")),
      ThemeToggle(ui, {}),
      MobileNav(ui, { current }),
    ),
  )
}

export function shell<N, C>(ui: UI, slug: string, ...content: ReadonlyArray<Child<N, C>>) {
  const { el } = ui
  return el(
    "div",
    { class: "docs-shell" },
    el("a", { class: "skip-link", href: "#content" }, "Skip to content"),
    header(ui, slug),
    el(
      "div",
      { class: "workspace" },
      el(
        "aside",
        { class: "sidebar" },
        SearchTrigger(ui, { id: "search-sidebar", shortcut: true }),
        SidebarNavigation(ui, { current: slug }),
      ),
      el("main", { id: "content", tabindex: -1, class: "page-wrap" }, ...content),
    ),
    SearchDialog(ui, {}),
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

/** A block of code with a button that copies it: `id` names the button, unique on the page. */
export function codeBlock(ui: UI, id: string, file: string, code: string) {
  const { el } = ui
  return CodeBlock(ui, {
    id,
    file,
    code,
    label: `Copy ${file}`,
    lines: [
      el(
        "span",
        { class: "line-numbers", "aria-hidden": "true" },
        code
          .split("\n")
          .map((_, i) => i + 1)
          .join("\n"),
      ),
    ],
    body: codeTokens(el, code),
  })
}

const trailSamples = [
  ["Map", "/trails/Calima?view=map"],
  ["Notes", "/trails/Tatacoa?view=notes"],
  ["Invalid", "/trails/Calima?view=list"],
  ["No match", "/places/Calima"],
] as const

const trailOrigin = "https://trails.example"

/** What `tree.match` says of a path typed into the demo. */
const matchTrail = (path: string) => {
  const url = URL.parse(path.trim(), trailOrigin)
  if (!url || !path.trim().startsWith("/") || url.origin !== trailOrigin)
    return Effect.succeed("Enter a local path starting with /")
  return Effect.map(tree.match(url), (match) =>
    Match.valueTags(match, {
      Matched: ({ routeId, params, search }) => `Matched · ${routeId}\nname = ${params.name}   view = ${search.view}`,
      Invalid: () => "Invalid · Use ?view=map or ?view=notes",
      NotFound: () => "NotFound · Try /trails/Calima?view=map",
    }),
  )
}

const firstTrail = trailSamples[0][1]
// Matching is synchronous: the first answer is ready when the module loads.
const firstMatch = Effect.runSync(matchTrail(firstTrail))

/** Type a path, or pick a sample, and see what the route tree makes of it. */
const TrailControls = Page.component(
  {
    name: "TrailControls",
    state: () => ({
      path: firstTrail as string,
      result: firstMatch,
      field: Input.local({ id: "trail-url" }),
      samples: trailSamples.map(([label]) => Button.local({ id: `trail-${label.toLowerCase().replace(" ", "-")}` })),
    }),
  },
  (_: {}, __, ui) => {
    const { el } = ui
    const { path, result, field, samples } = ui.state.value
    const show = (next: string) =>
      Effect.flatMap(matchTrail(next), (answer) => ui.state.update((s) => ({ ...s, path: next, result: answer })))
    return el(
      "div",
      { class: "trail-controls enhanced" },
      el("label", { for: "trail-url" }, "URL path"),
      field.render({ value: path, onValueChange: show }, () =>
        Input.Root(ui, field, { attrs: { id: "trail-url", value: path, spellcheck: false, autocomplete: "off" } }),
      ),
      el(
        "div",
        { class: "samples" },
        ...trailSamples.map(([label, sample], i) =>
          samples[i].render({}, () =>
            Button.Root(ui, samples[i], { attrs: { on: { click: () => show(sample) } } }, label),
          ),
        ),
      ),
      el("output", { for: "trail-url", id: "trail-result", "aria-live": "polite" }, result),
    )
  },
)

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
/** The MCP trace behind the times above, shown on request. */
const McpTrace = Page.component(
  { name: "McpTrace", state: () => ({ open: false, trace: Collapsible.local({ id: "mcp-trace" }) }) },
  (_: {}, __, ui) => {
    const { open, trace } = ui.state.value
    return trace.render({ open, onOpenChange: (next) => ui.state.update((s) => ({ ...s, open: next })) }, () =>
      Collapsible.Root(
        ui,
        trace,
        { attrs: { class: "trace-details" } },
        Collapsible.Trigger(ui, trace, { attrs: { class: "trace-trigger" } }, "Inspect the MCP trace"),
        Collapsible.Panel(
          ui,
          trace,
          { slotProps: { hiddenUntilFound: true } },
          ui.el("p", {}, "Selected fields from the delayed navigation, in milliseconds."),
          ui.el(
            "pre",
            {},
            ui.el(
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
      ),
    )
  },
)

function navigationTrace(ui: UI) {
  const { el } = ui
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
    McpTrace(ui, {}),
  )
}

function traceExample(ui: UI) {
  const { el } = ui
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
    navigationTrace(ui),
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

function agentPrompt(ui: UI) {
  const { el } = ui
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
    CodeBlock(ui, {
      id: "copy-agent-prompt",
      file: "Agent prompt",
      code: starterPrompt,
      label: "Copy agent prompt",
      lines: [],
      body: [starterPrompt],
    }),
  )
}

function getStarted(ui: UI) {
  const { el } = ui
  return el(
    "div",
    { class: "get-started" },
    el(
      "div",
      { class: "agent-start" },
      el("a", { class: "button-primary", href: "#agent-prompt" }, "Start with an agent", icon(el, "down")),
      el("a", { class: "quick-start", href: articleHref("quick-start") }, "Quick start", icon(el, "arrow")),
    ),
    InstallCommand(ui, { command: "npm create adeptus@latest" }),
  )
}

export function overview(ui: UI) {
  const { el } = ui
  return el(
    "div",
    { class: "landing" },
    el("a", { class: "skip-link", href: "#content" }, "Skip to content"),
    header(ui, "overview"),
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
            hero.headline,
            " ",
            el("br", {}),
            el("em", {}, hero.emphasis),
          ),
          el("p", {}, hero.description),
          getStarted(ui),
        ),
      ),
      el(
        "div",
        { class: "home-content" },
        howItWorks(el),
        cacheExample(el),
        traceExample(ui),
        agentPrompt(ui),
        comparison(ui),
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
    SearchDialog(ui, {}),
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

function sectionView(ui: UI, section: Article["sections"][number]) {
  const { el } = ui
  const { id, title, body, code, file, note, callout, table, list, demo, subsection } = section
  return el(
    "section",
    { id, class: subsection ? "doc-section subsection" : "doc-section", ref: outlineSection() },
    el(subsection ? "h3" : "h2", {}, el("a", { href: `#${id}` }, title)),
    ...body.split(/\n\s*\n/).map((paragraph) => el("p", {}, ...inline(el, paragraph))),
    ...(list ? [el("ul", { class: "doc-list" }, ...list.map((item) => el("li", {}, ...inline(el, item))))] : []),
    ...(table ? [tableBlock(el, table)] : []),
    ...(demo === "history" ? [NavigationDemo(ui, {})] : []),
    ...(code ? [codeBlock(ui, `copy-${id}`, file ?? "TypeScript", code)] : []),
    ...(demo === "route" ? [TrailControls(ui, {})] : []),
    ...(callout ? [calloutBlock(el, callout.kind, callout.body)] : []),
    ...(note ? [calloutBlock(el, "note", note)] : []),
  )
}

export function articlePage(ui: UI, article: Article) {
  const { el } = ui
  const index = articleIndex.findIndex((item) => item.slug === article.slug)
  const previous = articleIndex[index - 1]
  const next = articleIndex[index + 1]
  const links: ReadonlyArray<OutlineLink> = article.sections.map(({ id, title, subsection }) => ({
    id,
    title,
    nested: subsection === true,
  }))
  return shell(
    ui,
    article.slug,
    el(
      "div",
      { class: "article-layout" },
      el(
        "article",
        { class: "article", ref: outlineObserver() },
        el(
          "header",
          { class: "article-header" },
          el("span", { class: "article-group" }, article.group),
          el("h1", { tabindex: -1, "data-router-focus": true }, article.title),
          el("p", { class: "lead" }, ...inline(el, article.summary)),
        ),
        MobileToc(ui, { links, label: "Article sections" }),
        ...article.sections.map((section) => sectionView(ui, section)),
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
        CopyPage(ui, { markdown: () => markdown(article, location.origin) }),
        Toc(ui, { links }),
      ),
    ),
  )
}

export function notFound(ui: UI) {
  const { el } = ui
  return shell(
    ui,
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
