import type { Page } from "@adeptus/core/web"
import type { Child } from "@adeptus/core/renderer/template"
import { articles, type Article } from "./articles"
import { groups } from "./article-model"
import trailSource from "./trail.ts?raw"
import { articleHref } from "./paths"

type El = Page.TemplateUI["el"]

const icons: Record<string, string> = {
  "quick-start": "quick",
  routes: "routes",
  navigation: "navigation",
  "data-loading": "data",
  actions: "forms",
  "server-rendering": "server",
  "api-reference": "api",
  concepts: "book",
  examples: "overview",
  components: "components",
  devtools: "terminal",
  ui: "ui",
  cache: "cache",
  errors: "alert",
  http: "globe",
  testing: "check",
  sessions: "user",
  deployment: "launch",
}

const groupLabels = {
  "Start here": "Getting started",
  Guides: "Guides",
  Production: "Production",
  Reference: "Reference",
}

function icon(el: El, name: string) {
  return el("span", { class: "icon", style: `--icon:url('/icons.svg#${name}')`, "aria-hidden": "true" })
}

function navigation(el: El, current: string) {
  const item = (href: string, slug: string, label: string, symbol: string) =>
    el(
      "a",
      { class: "side-link", href, "aria-current": current === slug ? "page" : undefined },
      icon(el, symbol),
      label,
    )
  return el(
    "nav",
    { class: "sidebar-nav", "aria-label": "Documentation pages" },
    ...groups.map((group) =>
      el(
        "div",
        { class: "nav-group" },
        el("h2", {}, groupLabels[group]),
        ...(group === "Start here" ? [item("/", "overview", "Overview", "overview")] : []),
        ...articles
          .filter((article) => article.group === group)
          .map((article) => item(articleHref(article.slug), article.slug, article.title, icons[article.slug])),
      ),
    ),
    el(
      "div",
      { class: "nav-group resources" },
      el("h2", {}, "Resources"),
      el(
        "a",
        { class: "side-link", href: "https://effect.website/docs/" },
        icon(el, "book"),
        "Effect docs",
        icon(el, "external"),
      ),
    ),
  )
}

function header(el: El, current: string) {
  return el(
    "header",
    { class: "masthead" },
    el(
      "a",
      { class: "wordmark", href: "/", "aria-label": "Adeptus overview" },
      el("img", { src: "/adeptus.svg", alt: "Adeptus", width: 144, height: 40 }),
    ),
    el(
      "nav",
      { class: "top-nav", "aria-label": "Main" },
      el(
        "a",
        {
          href: articleHref("quick-start"),
          class: ["overview", "examples", "api-reference"].includes(current) ? "" : "selected",
        },
        "Documentation",
      ),
      el(
        "a",
        { href: articleHref("api-reference"), class: current === "api-reference" ? "selected" : "" },
        "API reference",
      ),
      el("a", { href: articleHref("examples"), class: current === "examples" ? "selected" : "" }, "Examples"),
    ),
    el(
      "div",
      { class: "header-tools" },
      el(
        "button",
        {
          type: "button",
          class: "search-trigger enhanced",
          "data-search-open": true,
          "aria-label": "Search documentation",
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
      ),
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
        type: "search",
        id: "search-input",
        "aria-label": "Search documentation",
        placeholder: "Search documentation…",
        autocomplete: "off",
      }),
      el(
        "button",
        { type: "button", class: "close-search", "aria-label": "Close search", "data-search-close": true },
        icon(el, "close"),
      ),
    ),
    el("p", { class: "search-status", role: "status" }),
    el("div", { class: "search-results" }),
  )
}

function shell(el: El, slug: string, title: string, group: string, ...content: Child[]) {
  return el(
    "div",
    { class: "docs-shell" },
    el("a", { class: "skip-link", href: "#content" }, "Skip to content"),
    header(el, slug),
    el(
      "div",
      { class: "workspace" },
      el(
        "aside",
        { class: "sidebar" },
        navigation(el, slug),
        el(
          "div",
          { class: "version" },
          el("span", { class: "version-dot" }),
          "adeptus",
          el("span", { class: "version-number" }, "v0.1.0"),
        ),
      ),
      el(
        "main",
        { id: "content", tabindex: -1 },
        el(
          "div",
          { class: "page-wrap" },
          el(
            "nav",
            { class: "breadcrumb", "aria-label": "Breadcrumb" },
            icon(el, "book"),
            el("a", { href: "/" }, "Docs"),
            icon(el, "chevron"),
            el("span", {}, group),
            icon(el, "chevron"),
            el("span", { "aria-current": "page" }, title),
          ),
          ...content,
        ),
      ),
    ),
    searchDialog(el),
  )
}

function inline(el: El, text: string): Child[] {
  return text.split(/(`[^`]+`|\[[^\]]+\]\((?:https:\/\/|\/)[^)\s]+\))/u).map((part) => {
    if (part.startsWith("`") && part.endsWith("`")) return el("code", {}, part.slice(1, -1))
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

function codeBlock(el: El, file: string, code: string) {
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
    el("pre", { tabindex: 0 }, el("code", {}, ...codeTokens(el, code))),
  )
}

const collections = [
  { title: "Getting started", icon: "book", links: ["quick-start", "concepts", "routes"] },
  { title: "Building your app", icon: "components", links: ["data-loading", "actions", "components"] },
  { title: "Going to production", icon: "launch", links: ["server-rendering", "testing", "deployment"] },
]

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
          el("div", { class: "hero-label" }, el("span", {}, "Adeptus"), "v0.1.0"),
          el(
            "h1",
            { tabindex: -1, "data-router-focus": true },
            "Full-stack apps",
            " ",
            el("br", {}),
            el("em", {}, "with Effect."),
          ),
          el(
            "p",
            {},
            "Write routes, data loaders, and views in TypeScript. Render the first page on the server and keep navigating in the browser.",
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
                el("a", { href: articleHref(slug) }, articles.find((a) => a.slug === slug)!.title, icon(el, "arrow")),
              ),
            ),
          ),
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
            el(
              "div",
              { class: "enhanced" },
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
            ),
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

export function articlePage(el: El, article: Article) {
  const index = articles.findIndex((item) => item.slug === article.slug)
  const previous = articles[index - 1]
  const next = articles[index + 1]
  const sectionLinks = () => article.sections.map((section) => el("a", { href: `#${section.id}` }, section.title))
  return shell(
    el,
    article.slug,
    article.title,
    groupLabels[article.group],
    el(
      "div",
      { class: "article-layout" },
      el(
        "article",
        { class: "article" },
        el(
          "header",
          { class: "article-header" },
          el("h1", { tabindex: -1, "data-router-focus": true }, article.title),
          el("p", { class: "lead" }, ...inline(el, article.summary)),
        ),
        el(
          "details",
          { class: "toc-mobile" },
          el("summary", {}, "On this page", icon(el, "down")),
          el("nav", { "aria-label": "Article sections" }, ...sectionLinks()),
        ),
        ...article.sections.map((section) =>
          el(
            "section",
            { id: section.id, class: "doc-section" },
            el("h2", {}, el("a", { href: `#${section.id}` }, section.title)),
            ...section.body.split(/\n\s*\n/).map((paragraph) => el("p", {}, ...inline(el, paragraph))),
            ...(section.code ? [codeBlock(el, section.file ?? "TypeScript", section.code)] : []),
          ),
        ),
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
        el("nav", { "aria-label": "On this page" }, el("h2", {}, "On this page"), ...sectionLinks()),
      ),
    ),
  )
}

export function notFound(el: El) {
  return shell(
    el,
    "not-found",
    "Page not found",
    "Documentation",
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
