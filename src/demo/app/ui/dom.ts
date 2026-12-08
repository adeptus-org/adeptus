// Startup errors can precede the router mount, so the browser entry draws them directly.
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

  return { element, heading }
}
