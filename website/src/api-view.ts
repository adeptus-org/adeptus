import type { Child } from "@adeptus/core/renderer/template"
import { type ApiIndex, type ApiModule, type ApiSymbol, moduleTitle, packageNames } from "./api-model"
import { apiHref } from "./paths"
import { MobileToc, type Outline, outlineObserver, outlineSection, Toc, type OutlineLink } from "./outline"
import { codeBlock, inline, shell, type UI } from "./view"

/** A part of a reference page: its sections register with the outline in the browser. */
type Node = Child<never, Outline>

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

/** The paragraphs of a doc comment and its examples; `id` names the examples' copy buttons. */
function paragraphs(ui: UI, id: string, text: string): Array<Child> {
  const { el } = ui
  // Extract fenced examples before folding the prose. Blank lines inside a
  // snippet separate statements, not paragraphs.
  return text.split(/^```\w*\n([\s\S]*?)\n```[ \t]*$/m).flatMap((block, index): Array<Child> => {
    if (index % 2 === 1) return [codeBlock(ui, `${id}-${index}`, "TypeScript", block)]
    return block
      .trim()
      .split(/\n\s*\n/)
      .filter(Boolean)
      .map((paragraph) => el("p", {}, ...inline(el, paragraph.replace(/\s*\n\s*/g, " "))))
  })
}

function details(ui: UI, symbol: ApiSymbol): Array<Child> {
  const { el } = ui
  const id = `copy-${symbol.path}`
  const tags = [
    ...(symbol.since ? [el("span", { class: "api-tag" }, "Since " + symbol.since)] : []),
    ...(symbol.deprecated ? [el("span", { class: "api-tag api-deprecated" }, "Deprecated: " + symbol.deprecated)] : []),
  ]
  return [
    ...(tags.length ? [el("p", { class: "api-tags" }, ...tags)] : []),
    ...paragraphs(ui, `${id}-doc`, symbol.doc ?? symbol.summary ?? ""),
    ...(symbol.declaration
      ? [codeBlock(ui, `${id}-declaration`, kindLabels[symbol.kind] ?? "Declaration", symbol.declaration)]
      : []),
    ...(symbol.examples ?? []).map((example, index) =>
      codeBlock(ui, `${id}-example-${index}`, `Example ${index + 1}`, example),
    ),
  ]
}

function member(ui: UI, symbol: ApiSymbol): Node {
  const { el } = ui
  return el(
    "section",
    { id: symbol.path, class: "doc-section subsection api-member", ref: outlineSection() },
    el("h4", {}, el("a", { href: `#${symbol.path}` }, el("code", {}, symbol.path))),
    ...details(ui, symbol),
  )
}

function symbolView(ui: UI, symbol: ApiSymbol): Node {
  const { el } = ui
  return el(
    "section",
    { id: symbol.path, class: "doc-section api-symbol", ref: outlineSection() },
    el(
      "h3",
      {},
      el("a", { href: `#${symbol.path}` }, el("code", {}, symbol.name)),
      " ",
      el("span", { class: "api-kind" }, kindLabels[symbol.kind] ?? symbol.kind),
    ),
    ...details(ui, symbol),
    ...(symbol.members ?? []).filter((item) => !item.internal).map((item) => member(ui, item)),
  )
}

function layout(ui: UI, header: Array<Child>, body: Array<Node>, toc: ReadonlyArray<OutlineLink>) {
  const { el } = ui
  return shell(
    ui,
    "api",
    el(
      "div",
      { class: "article-layout" },
      el(
        "article",
        { class: "article api-reference", ref: outlineObserver() },
        el("header", { class: "article-header" }, ...header),
        MobileToc(ui, { links: toc, label: "Module sections" }),
        ...body,
      ),
      el("aside", { class: "toc" }, Toc(ui, { links: toc })),
    ),
  )
}

export function apiModulePage(ui: UI, module: ApiModule) {
  const { el } = ui
  const groups = grouped(module.symbols)
  const toc = groups.flatMap(([category, symbols]): Array<OutlineLink> => [
    { id: `category-${slugOf(category)}`, title: category, nested: false },
    ...symbols.map((symbol) => ({ id: symbol.path, title: symbol.name, nested: true })),
  ])
  return layout(
    ui,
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
      ...paragraphs(ui, `copy-${module.pkg}-${module.module}`, module.doc || module.summary),
    ],
    groups.map(([category, symbols]) =>
      el(
        "section",
        { id: `category-${slugOf(category)}`, class: "api-category" },
        el("h2", {}, el("a", { href: `#category-${slugOf(category)}` }, category)),
        ...symbols.map((symbol) => symbolView(ui, symbol)),
      ),
    ),
    toc,
  )
}

export function apiIndexPage(ui: UI, index: ApiIndex) {
  const { el } = ui
  const packages = Object.keys(packageNames).filter((pkg) => index.some((module) => module.pkg === pkg))
  return layout(
    ui,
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
        { id: pkg, class: "doc-section", ref: outlineSection() },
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
    packages.map((pkg) => ({ id: pkg, title: packageNames[pkg] ?? pkg, nested: false })),
  )
}
