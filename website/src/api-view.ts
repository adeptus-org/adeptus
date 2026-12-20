import type { Child } from "@adeptus/core/renderer/template"
import { type ApiIndex, type ApiModule, type ApiSymbol, moduleTitle, packageNames } from "./api-model"
import { apiHref } from "./paths"
import { codeBlock, type El, icon, inline, shell } from "./view"

const kindLabels: Readonly<Record<string, string>> = {
  class: "Class",
  const: "Value",
  enum: "Enum",
  event: "Event",
  field: "Field",
  function: "Function",
  interface: "Interface",
  member: "Member",
  namespace: "Namespace",
  other: "Value",
  type: "Type",
}

const kindGroups: Readonly<Record<string, string>> = {
  class: "Classes",
  const: "Values",
  enum: "Enums",
  event: "Events",
  field: "Fields",
  function: "Functions",
  interface: "Interfaces",
  member: "Members",
  namespace: "Namespaces",
  other: "Values",
  type: "Types",
}

/** Where a symbol is listed: its `@category`, else what kind of thing it is. */
const categoryOf = (symbol: ApiSymbol) => symbol.category ?? kindGroups[symbol.kind] ?? "Other"

const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

function grouped(symbols: ReadonlyArray<ApiSymbol>) {
  const groups = new Map<string, Array<ApiSymbol>>()
  for (const symbol of symbols) {
    if (symbol.internal) continue
    const category = categoryOf(symbol)
    groups.set(category, [...(groups.get(category) ?? []), symbol])
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b))
}

function paragraphs(el: El, text: string): Array<Child> {
  // Extract fenced examples before folding the prose. Blank lines inside a
  // snippet separate statements, not paragraphs.
  return text.split(/^```\w*\n([\s\S]*?)\n```[ \t]*$/m).flatMap((block, index) => {
    if (index % 2 === 1) return [codeBlock(el, "TypeScript", block)]
    return block
      .trim()
      .split(/\n\s*\n/)
      .filter(Boolean)
      .map((paragraph) => el("p", {}, ...inline(el, paragraph.replace(/\s*\n\s*/g, " "))))
  })
}

function details(el: El, symbol: ApiSymbol): Array<Child> {
  const tags = [
    ...(symbol.since ? [el("span", { class: "api-tag" }, "Since " + symbol.since)] : []),
    ...(symbol.deprecated ? [el("span", { class: "api-tag api-deprecated" }, "Deprecated: " + symbol.deprecated)] : []),
  ]
  return [
    ...(tags.length ? [el("p", { class: "api-tags" }, ...tags)] : []),
    ...paragraphs(el, symbol.doc ?? symbol.summary ?? ""),
    ...(symbol.declaration ? [codeBlock(el, kindLabels[symbol.kind] ?? "Declaration", symbol.declaration)] : []),
    ...(symbol.examples ?? []).map((example, index) => codeBlock(el, `Example ${index + 1}`, example)),
  ]
}

function member(el: El, symbol: ApiSymbol): Child {
  return el(
    "section",
    { id: symbol.path, class: "doc-section subsection api-member" },
    el("h4", {}, el("a", { href: `#${symbol.path}` }, el("code", {}, symbol.path))),
    ...details(el, symbol),
  )
}

function symbolView(el: El, symbol: ApiSymbol): Child {
  return el(
    "section",
    { id: symbol.path, class: "doc-section api-symbol" },
    el(
      "h3",
      {},
      el("a", { href: `#${symbol.path}` }, el("code", {}, symbol.name)),
      " ",
      el("span", { class: "api-kind" }, kindLabels[symbol.kind] ?? symbol.kind),
    ),
    ...details(el, symbol),
    ...(symbol.members ?? []).filter((item) => !item.internal).map((item) => member(el, item)),
  )
}

function layout(el: El, header: Array<Child>, body: Array<Child>, toc: Array<Child>) {
  return shell(
    el,
    "api",
    el(
      "div",
      { class: "article-layout" },
      el(
        "article",
        { class: "article api-reference" },
        el("header", { class: "article-header" }, ...header),
        el(
          "details",
          { class: "toc-mobile" },
          el("summary", {}, "On this page", icon(el, "down")),
          el("nav", { "aria-label": "Module sections" }, ...toc),
        ),
        ...body,
      ),
      el("aside", { class: "toc" }, el("nav", { "aria-label": "On this page" }, el("h2", {}, "On this page"), ...toc)),
    ),
  )
}

export function apiModulePage(el: El, module: ApiModule) {
  const groups = grouped(module.symbols)
  const toc = groups.flatMap(([category, symbols]) => [
    el("a", { href: `#category-${slugOf(category)}` }, category),
    ...symbols.map((symbol) => el("a", { href: `#${symbol.path}`, class: "nested" }, symbol.name)),
  ])
  return layout(
    el,
    [
      el(
        "a",
        { class: "article-group", href: apiHref() },
        "API reference · " + (packageNames[module.pkg] ?? module.pkg),
      ),
      el("h1", { tabindex: -1, "data-router-focus": true }, moduleTitle(module)),
      ...(module.module === "journal-events"
        ? []
        : [el("p", { class: "lead" }, el("code", {}, `import { … } from "${module.specifier}"`))]),
      ...paragraphs(el, module.doc || module.summary),
    ],
    groups.map(([category, symbols]) =>
      el(
        "section",
        { id: `category-${slugOf(category)}`, class: "api-category" },
        el("h2", {}, el("a", { href: `#category-${slugOf(category)}` }, category)),
        ...symbols.map((symbol) => symbolView(el, symbol)),
      ),
    ),
    toc,
  )
}

export function apiIndexPage(el: El, index: ApiIndex) {
  const packages = Object.keys(packageNames).filter((pkg) => index.some((module) => module.pkg === pkg))
  return layout(
    el,
    [
      el("span", { class: "article-group" }, "Reference"),
      el("h1", { tabindex: -1, "data-router-focus": true }, "API reference"),
      el(
        "p",
        { class: "lead" },
        ...inline(
          el,
          "Browse public TypeScript exports by package and entry point. The reference comes from the installed declarations. For a map of what to import for which task, read [where imports live](/docs/api-reference).",
        ),
      ),
    ],
    packages.map((pkg) =>
      el(
        "section",
        { id: pkg, class: "doc-section" },
        el("h2", {}, el("a", { href: `#${pkg}` }, packageNames[pkg] ?? pkg)),
        el(
          "ul",
          { class: "doc-list api-modules" },
          ...index
            .filter((module) => module.pkg === pkg)
            .map((module) =>
              el(
                "li",
                {},
                el("a", { href: apiHref(module.pkg, module.module) }, el("code", {}, moduleTitle(module))),
                module.summary ? ": " : "",
                ...inline(el, module.summary),
              ),
            ),
        ),
      ),
    ),
    packages.map((pkg) => el("a", { href: `#${pkg}` }, packageNames[pkg] ?? pkg)),
  )
}
