import { Effect } from "effect"
import { markdown } from "./markdown"
import { tree } from "./trail"
import { articles } from "./articles"
import { apiHref, apiIndex, articleHref } from "./paths"
import { moduleTitle } from "./api-model"

const pages = [
  { title: "Overview", href: "/", context: "Getting started", text: "Introduction to Adeptus", sections: [] },
  ...articles.map((article) => ({
    title: article.title,
    href: articleHref(article.slug),
    context: article.group,
    text: article.summary,
    sections: article.sections,
  })),
  // The API reference's modules by name; their symbols load with each page.
  ...Effect.runSync(Effect.orElseSucceed(apiIndex, () => [])).map((module) => ({
    title: moduleTitle(module),
    href: apiHref(module.pkg, module.module),
    context: "API reference",
    text: module.summary,
    sections: [],
  })),
]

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

function appendHighlighted(target: HTMLElement, text: string, words: readonly string[]) {
  if (!words.length) {
    target.textContent = text
    return
  }
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  const regex = new RegExp(`(${escaped.join("|")})`, "gi")
  const parts = text.split(regex)
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    if (i % 2 === 1) {
      const mark = document.createElement("mark")
      mark.textContent = part
      target.append(mark)
    } else {
      target.append(document.createTextNode(part))
    }
  }
}

function searchResults(query: string) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word))
  const entries = pages.flatMap((page) => {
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
      const tableText = section.table?.rows.map(([a, b]) => `${a} ${b}`).join(" ") ?? ""
      const listText = section.list?.join(" ") ?? ""
      const calloutText = section.callout?.body ?? ""
      const searchable = [
        page.title,
        section.title,
        section.body,
        section.note,
        calloutText,
        listText,
        tableText,
        section.file,
        section.code,
      ].join(" ")
      if (matches(searchable)) {
        const snippetSource = [section.body, calloutText, section.note, listText, tableText].filter(Boolean).join(" ")
        results.push({
          title: section.title,
          href: page.href + "#" + section.id,
          context: `${page.context} › ${page.title}`,
          snippet: makeSnippet(snippetSource, words),
          rank: matches(section.title) ? 1 : 3,
        })
      }
    }
    return results
  })
  return { entries: entries.sort((a, b) => a.rank - b.rank), words }
}

function setActiveResult(dialog: HTMLDialogElement, nextIndex: number) {
  const links = Array.from(dialog.querySelectorAll<HTMLAnchorElement>(".search-results a"))
  if (!links.length) return
  const index = ((nextIndex % links.length) + links.length) % links.length
  links.forEach((link, i) => {
    if (i === index) {
      link.dataset.active = "true"
      link.setAttribute("aria-selected", "true")
      link.scrollIntoView({ block: "nearest" })
    } else {
      delete link.dataset.active
      link.setAttribute("aria-selected", "false")
    }
  })
}

function showResults(dialog: HTMLDialogElement, query: string) {
  const container = dialog.querySelector<HTMLElement>(".search-results")!
  const { entries, words } = searchResults(query)
  const visible = words.length ? entries.slice(0, MAX_RESULTS) : entries
  container.replaceChildren(
    ...visible.map((result, i) => {
      const link = document.createElement("a")
      link.href = result.href
      link.setAttribute("role", "option")
      if (i === 0) {
        link.dataset.active = "true"
        link.setAttribute("aria-selected", "true")
      } else {
        link.setAttribute("aria-selected", "false")
      }
      const crumb = document.createElement("span")
      crumb.className = "search-crumb"
      crumb.textContent = result.context
      const title = document.createElement("span")
      title.className = "search-title"
      appendHighlighted(title, result.title, words)
      link.append(crumb, title)
      if (result.snippet) {
        const snippet = document.createElement("span")
        snippet.className = "search-snippet"
        appendHighlighted(snippet, result.snippet, words)
        link.append(snippet)
      }
      return link
    }),
  )
  dialog.querySelector<HTMLElement>(".search-status")!.textContent = !query.trim()
    ? "Browse pages"
    : entries.length === 0
      ? "No matching pages or sections"
      : entries.length > MAX_RESULTS
        ? `Showing ${MAX_RESULTS} of ${entries.length} results`
        : `${entries.length} ${entries.length === 1 ? "result" : "results"}`
}

function openSearch(dialog: HTMLDialogElement) {
  if (dialog.open) return
  const input = dialog.querySelector<HTMLInputElement>("#search-input")!
  input.value = ""
  showResults(dialog, "")
  dialog.showModal()
  input.focus()
}

async function copyText(button: HTMLButtonElement) {
  const article = articles.find((item) => item.slug === button.dataset.copyPage)
  const code = button.closest(".code-block")?.querySelector("pre code")
  const contents = article ? markdown(article, location.origin) : code?.textContent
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
    label.textContent = article ? "Copy as markdown" : "Copy"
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
        if (event.key === "Escape") {
          event.preventDefault()
          dialog.close()
          return
        }
        const links = Array.from(dialog.querySelectorAll<HTMLAnchorElement>(".search-results a"))
        const activeIndex = links.findIndex((link) => link.dataset.active === "true")
        if (links.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault()
          const current = activeIndex === -1 ? 0 : activeIndex
          setActiveResult(dialog, event.key === "ArrowDown" ? current + 1 : current - 1)
        } else if (event.key === "Enter" && document.activeElement?.id === "search-input") {
          event.preventDefault()
          const target = links[activeIndex === -1 ? 0 : activeIndex]
          target?.click()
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
