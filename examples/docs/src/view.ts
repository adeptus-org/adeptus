import type { Page } from "effect-router/web"
import type { Child } from "effect-router/renderer/template"
import { articles, type Article } from "./articles"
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
}

const groups = ["Start here", "Guides", "Reference"] as const
const groupLabels = { "Start here": "Getting started", Guides: "Core guides", Reference: "Reference" }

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
      { class: "wordmark", href: "/", "aria-label": "Effect Router overview" },
      el("img", { src: "/mark.svg", alt: "", width: 30, height: 30 }),
      "Effect Router",
    ),
    el(
      "nav",
      { class: "top-nav", "aria-label": "Main" },
      el("a", { href: "/", class: current === "api-reference" ? "" : "selected" }, "Documentation"),
      el(
        "a",
        { href: articleHref("api-reference"), class: current === "api-reference" ? "selected" : "" },
        "API reference",
      ),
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
          "effect-router",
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
  return text
    .split(/(`[^`]+`)/)
    .map((part) => (part.startsWith("`") && part.endsWith("`") ? el("code", {}, part.slice(1, -1)) : part))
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

const sampleRoute = `import { Effect, Schema } from "effect"
import { Route } from "effect-router"

export const project = Route.define({
  id: "project",
  params: Schema.Struct({ id: Schema.String }),
  load: ({ params }) => Effect.succeed({ id: params.id }),
})`

const guideCards = [
  {
    slug: "routes",
    icon: "routes",
    title: "Route definitions",
    text: "Map URLs to typed parameters and nested route trees.",
  },
  {
    slug: "data-loading",
    icon: "data",
    title: "Data loading",
    text: "Load route data with Effect and share cached queries.",
  },
  {
    slug: "navigation",
    icon: "navigation",
    title: "Navigation",
    text: "Build typed links and control when the next page appears.",
  },
]

export function overview(el: El) {
  return shell(
    el,
    "overview",
    "Overview",
    "Getting started",
    el(
      "section",
      { class: "hero" },
      el("div", { class: "hero-grid", "aria-hidden": "true" }),
      el("img", { class: "hero-art", src: "/route-field.webp", alt: "", fetchpriority: "high" }),
      el(
        "div",
        { class: "hero-copy" },
        el("div", { class: "hero-label" }, el("span", { class: "signal" }), "Framework documentation"),
        el("h1", { tabindex: -1, "data-router-focus": true }, "Effect Router"),
        el(
          "p",
          {},
          "A full-stack router for TypeScript. Define typed routes, load data with Effect, and render on the server or in the browser.",
        ),
        el(
          "div",
          { class: "hero-actions" },
          el("a", { class: "button-primary", href: articleHref("quick-start") }, "Quick start", icon(el, "arrow")),
          el(
            "a",
            { class: "button-secondary", href: articleHref("api-reference") },
            "API reference",
            icon(el, "chevron"),
          ),
        ),
      ),
      el("div", { class: "figure-caption" }, el("span", { class: "plot-line" }), "Route topology"),
    ),
    el(
      "section",
      { class: "guide-index", id: "guides" },
      el("h2", {}, "Core guides"),
      el(
        "div",
        { class: "guide-grid" },
        ...guideCards.map((card) =>
          el(
            "a",
            { class: "guide-card", href: articleHref(card.slug) },
            el(
              "div",
              { class: "card-top" },
              el("span", { class: "topic-icon" }, icon(el, card.icon)),
              icon(el, "arrow"),
            ),
            el("h3", {}, card.title),
            el("p", {}, card.text),
          ),
        ),
      ),
    ),
    el(
      "section",
      { class: "route-example" },
      el(
        "div",
        { class: "example-heading" },
        el("h2", {}, "Anatomy of a route"),
        el("a", { href: articleHref("routes") }, "Route definitions", icon(el, "arrow")),
      ),
      el("p", {}, "A route gives its inputs a schema and its data a loader. The route tree assigns it a URL."),
      codeBlock(el, "routes.ts", sampleRoute),
    ),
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
            el("h2", {}, section.title),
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
