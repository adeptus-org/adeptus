import { Array as Arr, Context, Effect, Layer, Option, SubscriptionRef } from "effect"
import { Navigator, Page } from "@adeptus/core/web"
import type { Child } from "@adeptus/core/renderer/template"
import { Command } from "@adeptus/ui/command"
import { Dialog, type DialogHandle } from "@adeptus/ui/dialog"
import { moduleTitle, type ApiIndex } from "./api-model"
import type { SearchIndex, SearchSection } from "./article-model"
import { apiHref, apiIndex, articleHref, articleIndex, searchIndex } from "./paths"

interface SearchPage {
  readonly title: string
  readonly href: string
  readonly context: string
  readonly text: string
  readonly sections: ReadonlyArray<SearchSection>
}

/** The pages search finds, with the sections of each guide once `index` has loaded. */
function searchPages(index: SearchIndex, modules: ApiIndex): ReadonlyArray<SearchPage> {
  const sections = new Map(index.map((guide) => [guide.slug, guide.sections]))
  return [
    { title: "Overview", href: "/", context: "Getting started", text: "Introduction to Adeptus", sections: [] },
    ...articleIndex.map((article) => ({
      title: article.title,
      href: articleHref(article.slug),
      context: article.group,
      text: article.summary,
      sections: sections.get(article.slug) ?? [],
    })),
    // The API reference's modules by name; their symbols load with each page.
    ...modules.map((module) => ({
      title: moduleTitle(module),
      href: apiHref(module.pkg, module.module),
      context: "API reference",
      text: module.summary,
      sections: [],
    })),
  ]
}

const MAX_RESULTS = 24

function stripInline(text: string) {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

function makeSnippet(text: string, words: readonly string[]) {
  const clean = stripInline(text)
  if (!clean) return ""
  if (!words.length) return clean.slice(0, 120)
  const lower = clean.toLowerCase()
  let index = -1
  for (const word of words) {
    const pos = lower.indexOf(word)
    if (pos !== -1 && (index === -1 || pos < index)) index = pos
  }
  if (index === -1) return clean.slice(0, 120)
  const start = Math.max(0, index - 36)
  const end = Math.min(clean.length, start + 132)
  return (start > 0 ? "…" : "") + clean.slice(start, end).trim() + (end < clean.length ? "…" : "")
}

interface SearchResult {
  readonly title: string
  readonly href: string
  readonly context: string
  readonly snippet: string
  readonly rank: number
}

function searchResults(pages: ReadonlyArray<SearchPage>, query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word))
  const entries = pages.flatMap((page): Array<SearchResult> => {
    const main = {
      title: page.title,
      href: page.href,
      context: page.context,
      snippet: words.length ? makeSnippet(page.text, words) : "",
    }
    if (!words.length) return [{ ...main, rank: 0 }]
    const results = []
    if (matches(page.title + " " + page.text)) results.push({ ...main, rank: matches(page.title) ? 0 : 2 })
    for (const section of page.sections) {
      if (matches([page.title, section.title, section.prose, section.code].join(" "))) {
        results.push({
          title: section.title,
          href: page.href + "#" + section.id,
          context: `${page.context} › ${page.title}`,
          snippet: makeSnippet(section.prose, words),
          rank: matches(section.title) ? 1 : 3,
        })
      }
    }
    return results
  })
  const sorted = entries.sort((a, b) => a.rank - b.rank)
  return { entries: sorted, visible: words.length ? sorted.slice(0, MAX_RESULTS) : sorted, words }
}

function status(query: string, found: number) {
  if (!query.trim()) return "Browse pages"
  if (found === 0) return "No matching pages or sections"
  if (found > MAX_RESULTS) return `Showing ${MAX_RESULTS} of ${found} results`
  return `${found} ${found === 1 ? "result" : "results"}`
}

/** The text with each of the words it contains marked. */
function highlighted(ui: Page.TemplateUI, text: string, words: readonly string[]): Array<Child> {
  if (!words.length) return [text]
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  return text
    .split(new RegExp(`(${escaped.join("|")})`, "gi"))
    .flatMap((part, i): Array<Child> => (!part ? [] : i % 2 === 1 ? [ui.el("mark", {}, part)] : [part]))
}

/** Search over the guides' titles and summaries at once, and over their sections from
 * the moment their index has loaded: opening search asks for it. Its dialog is the
 * app's, so the header's and the sidebar's buttons open the same one. */
export class Search extends Context.Service<
  Search,
  {
    readonly dialog: DialogHandle
    readonly query: SubscriptionRef.SubscriptionRef<string>
    readonly pages: SubscriptionRef.SubscriptionRef<ReadonlyArray<SearchPage>>
    /** The pages with every guide's sections, once their index has loaded. */
    readonly complete: Effect.Effect<ReadonlyArray<SearchPage>>
    readonly close: Effect.Effect<void>
  }
>()("docs/Search") {
  static readonly layer = Layer.effect(
    Search,
    Effect.gen(function* () {
      const modules = yield* Effect.orElseSucceed(apiIndex, () => [])
      const query = yield* SubscriptionRef.make("")
      const pages = yield* SubscriptionRef.make(searchPages([], modules))
      const complete = yield* Effect.cached(
        searchIndex.pipe(
          Effect.map((index) => searchPages(index, modules)),
          Effect.tap((all) => SubscriptionRef.set(pages, all)),
          // Titles and summaries still find every page.
          Effect.catchCause((cause) =>
            Effect.logError("Could not load the search index", cause).pipe(Effect.andThen(SubscriptionRef.get(pages))),
          ),
        ),
      )
      const dialog = yield* Dialog.make({
        id: "doc-search",
        defaultOpen: false,
        onOpenChange: (open) =>
          Effect.when(SubscriptionRef.set(query, "").pipe(Effect.andThen(complete)), Effect.succeed(open)),
      })
      return Search.of({
        dialog,
        query,
        pages,
        complete,
        close: Effect.sync(() => dialog.instance.api.setOpen(false)),
      })
    }),
  )
}

/** A button that opens search. `shortcut` gives it ⌘K or Ctrl+K: one button per page has it. */
export const SearchTrigger = Page.component(
  {
    name: "SearchTrigger",
    uses: { search: Search },
    follows: ({ search }) => ({ tick: search.dialog.tick }),
  },
  ({ id, shortcut }: { readonly id: string; readonly shortcut: boolean }, { search }, ui) =>
    Dialog.Trigger(
      ui,
      search.dialog,
      {
        slotProps: { id, shortcut: shortcut ? "mod+k ctrl+k" : undefined },
        attrs: { class: "search-trigger enhanced", "aria-label": "Search docs" },
      },
      ui.el("span", { class: "icon", style: "--icon:url('/icons.svg#search')", "aria-hidden": "true" }),
      ui.el("span", { class: "search-label" }, "Search docs…"),
      ui.el(
        "kbd",
        { "aria-hidden": "true" },
        ui.el("span", { class: "shortcut-mac" }, "⌘"),
        ui.el("span", { class: "shortcut-ctrl" }, "Ctrl"),
        " K",
      ),
    ),
)

/** The search dialog: a command list over the pages and sections that match. */
export const SearchDialog = Page.component(
  {
    name: "SearchDialog",
    state: () => ({
      highlight: null as string | null,
      command: Command.local({ id: "doc-search-results", filter: false, announcement: () => null }),
    }),
    uses: { search: Search, nav: Navigator },
    follows: ({ search }) => ({ tick: search.dialog.tick, query: search.query, pages: search.pages }),
  },
  (_: {}, { search, nav }, ui, { query, pages }) => {
    const { highlight, command } = ui.state.value
    const { entries, visible, words } = searchResults(pages, query)
    const open = (href: string) => search.close.pipe(Effect.andThen(nav.go(href)))
    // A query typed before the sections loaded is answered once they have: Enter opens
    // the result at the highlighted position among the complete results.
    const openHighlighted = Effect.gen(function* () {
      const position = Math.max(
        visible.findIndex((result) => result.href === highlight),
        0,
      )
      const all = yield* search.complete
      const target = Arr.get(searchResults(all, query).visible, position)
      yield* Option.match(target, { onNone: () => Effect.void, onSome: (result) => open(result.href) })
    })
    return ui.el(
      "div",
      { class: "search-host" },
      Dialog.Backdrop(ui, search.dialog, { attrs: { class: "search-backdrop" } }),
      Dialog.Content(
        ui,
        search.dialog,
        {
          slotProps: { initialFocus: "#search-input" },
          attrs: { id: "doc-search", class: "search-dialog", "aria-label": "Search documentation" },
        },
        command.render(
          {
            query,
            value: highlight,
            onQueryChange: (next) => SubscriptionRef.set(search.query, next),
            onValueChange: (next) => ui.state.update((state) => ({ ...state, highlight: next })),
            onAction: open,
          },
          () =>
            Command.Root(
              ui,
              command,
              { attrs: { class: "search-command" } },
              ui.el(
                "div",
                { class: "search-row" },
                ui.el("span", { class: "icon", style: "--icon:url('/icons.svg#search')", "aria-hidden": "true" }),
                Command.Input(ui, command, {
                  attrs: {
                    id: "search-input",
                    "aria-label": "Search documentation",
                    placeholder: "Search documentation…",
                    autocomplete: "off",
                    spellcheck: false,
                    on: {
                      keydown: (event) => {
                        if (event.isComposing) return
                        // The list has no pages to go back through: Escape closes search.
                        if (event.key === "Escape") {
                          event.preventDefault()
                          return search.close
                        }
                        if (event.key !== "Enter") return
                        event.preventDefault()
                        return openHighlighted
                      },
                    },
                  },
                }),
                Dialog.Close(
                  ui,
                  search.dialog,
                  { attrs: { class: "close-search", "aria-label": "Close search" } },
                  ui.el("kbd", { "aria-hidden": "true" }, "ESC"),
                ),
              ),
              ui.el("p", { class: "search-status", role: "status" }, status(query, entries.length)),
              Command.List(
                ui,
                command,
                { attrs: { class: "search-results", "aria-label": "Search results" } },
                ...visible.map((result) =>
                  Command.Item(
                    ui,
                    command,
                    { slotProps: { value: result.href, label: result.title }, attrs: { key: result.href } },
                    ui.el("span", { class: "search-crumb" }, result.context),
                    ui.el("span", { class: "search-title" }, ...highlighted(ui, result.title, words)),
                    ...(result.snippet
                      ? [ui.el("span", { class: "search-snippet" }, ...highlighted(ui, result.snippet, words))]
                      : []),
                  ),
                ),
              ),
            ),
        ),
        ui.el(
          "div",
          { class: "search-footer", "aria-hidden": "true" },
          ui.el("span", {}, ui.el("kbd", {}, "↑"), ui.el("kbd", {}, "↓"), " Navigate"),
          ui.el("span", {}, ui.el("kbd", {}, "↵"), " Open"),
          ui.el("span", {}, ui.el("kbd", {}, "ESC"), " Close"),
        ),
      ),
    )
  },
)
