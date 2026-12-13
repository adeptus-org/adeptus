import { Effect } from "effect"
import { tree } from "./trail"
import { articles } from "./articles"
import { articleHref } from "./paths"

const pages = [
  { title: "Overview", href: "/", context: "Getting started", text: "Introduction to Adeptus", sections: [] },
  ...articles.map((article) => ({
    title: article.title,
    href: articleHref(article.slug),
    context: article.group,
    text: article.summary,
    sections: article.sections,
  })),
]

function searchResults(query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word))
  const entries = pages.flatMap((page) => {
    const main = { title: page.title, href: page.href, context: page.context }
    if (!words.length) return [{ ...main, rank: 0 }]
    const results = []
    if (matches(page.title + " " + page.text)) results.push({ ...main, rank: matches(page.title) ? 0 : 2 })
    for (const section of page.sections) {
      if (matches([page.title, section.title, section.body, section.code].join(" "))) {
        results.push({
          title: section.title,
          href: page.href + "#" + section.id,
          context: page.title,
          rank: matches(section.title) ? 1 : 3,
        })
      }
    }
    return results
  })
  return entries.sort((a, b) => a.rank - b.rank)
}

function showResults(dialog: HTMLDialogElement, query: string) {
  const container = dialog.querySelector<HTMLElement>(".search-results")!
  const results = searchResults(query)
  container.replaceChildren(
    ...results.map((result) => {
      const link = document.createElement("a")
      link.href = result.href
      link.textContent = result.title
      const context = document.createElement("small")
      context.textContent = result.context
      link.append(context)
      return link
    }),
  )
  dialog.querySelector<HTMLElement>(".search-status")!.textContent = !query.trim()
    ? "Browse pages"
    : results.length
      ? `${results.length} ${results.length === 1 ? "result" : "results"}`
      : "No matching pages or sections"
}

function openSearch(dialog: HTMLDialogElement) {
  if (dialog.open) return
  const input = dialog.querySelector<HTMLInputElement>("#search-input")!
  input.value = ""
  showResults(dialog, "")
  dialog.showModal()
  input.focus()
}

async function copyCode(button: HTMLButtonElement) {
  const code = button.closest(".code-block")?.querySelector("pre code")
  if (!code) return
  const label = button.querySelector<HTMLElement>("[aria-live]")!
  try {
    await navigator.clipboard.writeText(code.textContent ?? "")
    label.textContent = "Copied"
  } catch {
    // Selecting the snippet keeps copying available where the Clipboard API is restricted.
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    label.textContent = "Code selected"
  }
  window.setTimeout(() => {
    label.textContent = "Copy"
  }, 2000)
}

export function updateTrail() {
  const input = document.querySelector<HTMLInputElement>("#trail-url")
  const output = document.querySelector<HTMLOutputElement>("#trail-result")
  if (!input || !output) return
  const path = input.value.trim()
  const url = URL.parse(path, location.origin)
  if (!url || !path.startsWith("/") || url.origin !== location.origin) {
    output.value = "Enter a local path starting with /"
    return
  }
  const match = Effect.runSync(tree.match(url))
  switch (match._tag) {
    case "Matched":
      output.value = `Matched · ${match.routeId}\nname = ${match.params.name}   view = ${match.search.view}`
      break
    case "Invalid":
      output.value = "Invalid · Use ?view=map or ?view=notes"
      break
    case "NotFound":
      output.value = "NotFound · Try /trails/Calima?view=map"
  }
}

export function startInteractions() {
  updateTrail()
  document.documentElement.dataset.enhanced = ""
  document.documentElement.toggleAttribute("data-apple-keyboard", /Mac|iPhone|iPad/.test(navigator.platform))
  const controller = new AbortController()
  const { signal } = controller

  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element)) return
      const dialog = document.querySelector<HTMLDialogElement>("#doc-search")
      const menu = document.querySelector<HTMLDetailsElement>(".mobile-nav[open]")
      if (menu && (!menu.contains(event.target) || event.target.closest("a"))) menu.open = false

      const sample = event.target.closest<HTMLButtonElement>("[data-trail]")
      const input = document.querySelector<HTMLInputElement>("#trail-url")
      if (sample && input) {
        input.value = sample.dataset.trail ?? ""
        updateTrail()
      } else if (event.target.closest("[data-search-open]") && dialog) {
        openSearch(dialog)
      } else if (
        dialog?.open &&
        (event.target === dialog || event.target.closest("[data-search-close], .search-results a"))
      ) {
        dialog.close()
      } else if (event.target.closest("[data-theme-toggle]")) {
        const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"
        document.documentElement.dataset.theme = theme
        try {
          localStorage.setItem("adeptus-docs-theme", theme)
        } catch {
          /* Storage is optional. */
        }
      } else {
        const copy = event.target.closest<HTMLButtonElement>("button[data-copy]")
        if (copy) void copyCode(copy)
      }
    },
    { signal },
  )

  document.addEventListener(
    "input",
    (event) => {
      const input = event.target
      if (!(input instanceof HTMLInputElement)) return
      if (input.id === "trail-url") return updateTrail()
      if (input.id !== "search-input") return
      const dialog = input.closest("dialog")
      if (dialog) showResults(dialog, input.value)
    },
    { signal },
  )

  document.addEventListener(
    "keydown",
    (event) => {
      const dialog = document.querySelector<HTMLDialogElement>("#doc-search")
      if (!dialog) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        openSearch(dialog)
      } else if (dialog.open) {
        const links = Array.from(dialog.querySelectorAll<HTMLAnchorElement>(".search-results a"))
        const index = links.findIndex((link) => link === document.activeElement)
        if (links.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault()
          const next = event.key === "ArrowDown" ? (index + 1) % links.length : index < 1 ? links.length - 1 : index - 1
          links[next].focus()
        } else if (event.key === "Enter" && document.activeElement?.id === "search-input") {
          event.preventDefault()
          links[0]?.click()
        }
      } else if (event.key === "Escape") {
        const menu = document.querySelector<HTMLDetailsElement>(".mobile-nav[open]")
        if (menu) {
          menu.open = false
          menu.querySelector("summary")?.focus()
        }
      }
    },
    { signal },
  )
  if (import.meta.hot) import.meta.hot.dispose(() => controller.abort())
}
