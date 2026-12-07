import type { ResourceState } from "../../../router"
import type { ViewTools } from "../../../router/web"
import type { ProjectCard } from "../domain/project"

/**
 * The demo's building blocks, over a document: the page's in a browser, the
 * request's own on a server (`ViewTools.document`). Each view takes them from its
 * props, so it never reads the global `document`, and two requests drawn at once on a
 * server never share one.
 */
export const dom = (document: Document) => {
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
    const result = document.createElement(tag)
    result.className = className
    if (text !== undefined) result.textContent = text
    return result
  }

  function heading(text: string) {
    const h1 = element("h1", "view-title", text)
    h1.tabIndex = -1
    h1.dataset.routerFocus = ""
    return h1
  }

  function fragment(...nodes: Array<Node>) {
    const result = document.createDocumentFragment()
    result.append(...nodes)
    return result
  }

  function projectArt(id: ProjectCard["artwork"]) {
    const art = element("span", `project-art art-${id}`)
    art.setAttribute("aria-hidden", "true")
    art.append(element("i", ""), element("i", ""), element("i", ""))
    return art
  }

  function link(href: string, key: string, className: string, text?: string) {
    const anchor = element("a", className, text)
    anchor.href = href
    anchor.dataset.routerLink = key
    return anchor
  }

  function arrow() {
    const mark = element("span", "project-action", "→")
    mark.setAttribute("aria-hidden", "true")
    return mark
  }

  function backLink() {
    return link("/", "volver", "back-link", "← Todos los proyectos")
  }

  /** A link that says how its navigation is going, under it. */
  function withFeedback(tools: ViewTools, container: HTMLElement, anchor: HTMLAnchorElement, signal: AbortSignal) {
    const href = anchor.getAttribute("href")!
    const key = anchor.dataset.routerLink!
    const feedback = element("div", "card-feedback")
    const message = element("span", "feedback-message")
    const retry = element("button", "retry-button", "Reintentar")
    message.setAttribute("role", "status")
    message.id = `status-${key}`
    anchor.setAttribute("aria-describedby", message.id)
    retry.type = "button"
    retry.style.visibility = "hidden"
    retry.addEventListener("click", () => tools.navigate(href, { key }), { signal })
    feedback.append(message, retry)
    container.append(feedback)
    tools.linkState(href, (state) => {
      message.textContent = state.status === "loading" ? "Cargando proyecto…" : state.message ?? ""
      container.dataset.status = state.status
      message.toggleAttribute("data-error", state.status === "error")
      // Hidden, not removed: the line stays, so the card keeps its height.
      feedback.toggleAttribute("data-idle", state.status === "idle")
      if (state.status !== "error" && document.activeElement === retry) anchor.focus({ preventScroll: true })
      retry.style.visibility = state.status === "error" ? "visible" : "hidden"
    }, { key, until: signal })
  }

  function section(title: string) {
    const details = element("details", "notes-section")
    const content = element("div", "notes-content")
    content.setAttribute("aria-live", "polite")
    details.append(element("summary", "notes-title", title), content)
    return { details, content }
  }

  function showList(into: HTMLElement, state: ResourceState<ReadonlyArray<string>, never>, pending: string) {
    const status = state._tag
    if (into.dataset.state === status) return
    into.dataset.state = status
    if (status === "Loading") return into.replaceChildren(element("span", "resource-state", pending))
    if (status === "Failed") {
      const failed = element("span", "resource-state", state.error.message)
      failed.toggleAttribute("data-error", true)
      return into.replaceChildren(failed)
    }
    const list = element("ul", "note-list")
    for (const item of state.value) list.append(element("li", "note-item", item))
    into.replaceChildren(list)
  }


  function errorScreen(title: string, detail: string, retry: (() => void) | null) {
    const box = element("div", "route-error")
    box.append(heading(title), element("p", "view-description", detail))
    if (retry) {
      const button = element("button", "retry-button", "Reintentar")
      button.type = "button"
      button.addEventListener("click", retry)
      box.append(button)
    }
    return fragment(backLink(), box)
  }

  function loadingScreen() {
    const status = element("p", "view-loading", "Cargando…")
    status.setAttribute("role", "status")
    return status
  }
  return { element, heading, fragment, projectArt, link, arrow, backLink, withFeedback, section, showList, errorScreen, loadingScreen }
}
export type Dom = ReturnType<typeof dom>
