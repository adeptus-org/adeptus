import { Effect } from "effect"
import { tree } from "./trail"
import { articles, type Article } from "./articles"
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
      if (matches([page.title, section.title, section.body, section.note, section.file, section.code].join(" "))) {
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

function markdown(article: Article) {
  const absoluteLinks = (text: string) =>
    text.replace(/\]\((\/[^)\s]+)\)/g, (_, path: string) => "](" + new URL(path, location.origin).href + ")")
  const url = new URL(articleHref(article.slug), location.origin).href
  const blocks = ["# " + article.title, url, absoluteLinks(article.summary)]
  for (const section of article.sections) {
    blocks.push((section.subsection ? "### " : "## ") + section.title, absoluteLinks(section.body))
    if (section.code) {
      if (section.file) blocks.push("**" + section.file + "**")
      blocks.push("```\n" + section.code + "\n```")
    }
    if (section.demo) blocks.push("[Try the route](" + url + "#" + section.id + ")")
    if (section.note) blocks.push("> " + absoluteLinks(section.note))
  }
  return blocks.join("\n\n")
}

async function copyText(button: HTMLButtonElement) {
  const article = articles.find((item) => item.slug === button.dataset.copyPage)
  const code = button.closest(".code-block")?.querySelector("pre code")
  const contents = article ? markdown(article) : code?.textContent
  if (!contents) return
  const label = button.querySelector<HTMLElement>("[aria-live]")!
  try {
    await navigator.clipboard.writeText(contents)
    label.textContent = "Copied"
  } catch {
    if (code) {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      label.textContent = "Code selected"
    } else {
      label.textContent = "Copy unavailable"
    }
  }
  window.setTimeout(() => {
    label.textContent = article ? "Copy page" : "Copy"
  }, 2000)
}

function highlightSection() {
  const sections = document.querySelectorAll<HTMLElement>(".doc-section")
  if (!sections.length) return
  const top = parseFloat(getComputedStyle(sections[0]).scrollMarginTop) + 8
  const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
  let active = sections[0]
  for (const section of sections) {
    if (!atEnd && section.getBoundingClientRect().top > top) break
    active = section
    // Two short sections near the end may share the same maximum scroll offset.
    if (atEnd && location.hash === "#" + section.id && section.getBoundingClientRect().top >= top - 8) break
  }
  for (const outline of document.querySelectorAll(".toc, .toc-mobile")) {
    const current = outline.querySelector<HTMLAnchorElement>("[aria-current]")
    if (current?.hash === "#" + active.id) continue
    current?.removeAttribute("aria-current")
    const link = outline.querySelector<HTMLAnchorElement>(`a[href="#${active.id}"]`)
    link?.setAttribute("aria-current", "location")
    if (link && outline.matches(".toc")) {
      const bounds = link.getBoundingClientRect()
      const frame = outline.getBoundingClientRect()
      if (bounds.bottom > frame.bottom) outline.scrollTop += bounds.bottom - frame.bottom
      if (bounds.top < frame.top) outline.scrollTop += bounds.top - frame.top
    }
  }
}

export function updateReader() {
  updateTrail()
  requestAnimationFrame(highlightSection)
}

function updateTrail() {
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
  updateReader()
  document.documentElement.dataset.enhanced = ""
  document.documentElement.toggleAttribute("data-apple-keyboard", /Mac|iPhone|iPad/.test(navigator.platform))
  const controller = new AbortController()
  const { signal } = controller

  window.addEventListener("scroll", highlightSection, { signal, passive: true })
  window.addEventListener("resize", highlightSection, { signal })
  window.addEventListener("hashchange", highlightSection, { signal })

  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element)) return
      const dialog = document.querySelector<HTMLDialogElement>("#doc-search")
      const menu = document.querySelector<HTMLDetailsElement>(".mobile-nav[open]")
      if (menu && (!menu.contains(event.target) || event.target.closest("a"))) menu.open = false

      const outline = document.querySelector<HTMLDetailsElement>(".toc-mobile[open]")
      if (outline && (!outline.contains(event.target) || event.target.closest("a"))) outline.open = false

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
        const copy = event.target.closest<HTMLButtonElement>("button[data-copy], button[data-copy-page]")
        if (copy) void copyText(copy)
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
        const menu = document.querySelector<HTMLDetailsElement>(".mobile-nav[open], .toc-mobile[open]")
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
