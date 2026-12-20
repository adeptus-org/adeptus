/**
 * The page as an agent reads it: one line per node that has a role or text, indented
 * under the nodes that contain it, with its accessible name and state. Form values
 * are never read: a field shows its label and type only.
 */

const skipped = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "LINK", "META"])

const inputRoles: Readonly<Record<string, string>> = {
  checkbox: "checkbox",
  radio: "radio",
  range: "slider",
  button: "button",
  submit: "button",
  reset: "button",
  image: "button",
  search: "searchbox",
  number: "spinbutton",
}

const tagRoles: Readonly<Record<string, string>> = {
  BUTTON: "button",
  NAV: "navigation",
  MAIN: "main",
  HEADER: "banner",
  FOOTER: "contentinfo",
  ASIDE: "complementary",
  FORM: "form",
  UL: "list",
  OL: "list",
  LI: "listitem",
  TABLE: "table",
  TR: "row",
  TD: "cell",
  TH: "columnheader",
  IMG: "img",
  DIALOG: "dialog",
  SELECT: "combobox",
  TEXTAREA: "textbox",
  ARTICLE: "article",
  FIELDSET: "group",
  LABEL: "label",
  SUMMARY: "button",
  DETAILS: "group",
  OPTION: "option",
  PROGRESS: "progressbar",
}

const roleOf = (element: Element): string | undefined => {
  const explicit = element.getAttribute("role")
  if (explicit) return explicit.split(" ")[0]
  const tag = element.tagName.toUpperCase()
  if (/^H[1-6]$/.test(tag)) return "heading"
  if (tag === "A") return element.hasAttribute("href") ? "link" : undefined
  if (tag === "INPUT")
    return element.getAttribute("type") === "hidden"
      ? undefined
      : (inputRoles[element.getAttribute("type") ?? ""] ?? "textbox")
  if (tag === "SECTION")
    return element.hasAttribute("aria-label") || element.hasAttribute("aria-labelledby") ? "region" : undefined
  return tagRoles[tag]
}

const squash = (text: string, max = 80) => {
  const one = text.replace(/\s+/g, " ").trim()
  return one.length > max ? one.slice(0, max - 1) + "…" : one
}

const labelledBy = (element: Element) =>
  (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => {
      const label = element.ownerDocument.getElementById(id)
      if (!label) return ""
      // An explicitly referenced hidden label can still name a visible control.
      return excluded(label) || invisible(label) ? label.textContent : visibleText(label)
    })
    .join(" ")
    .trim()

const labelFor = (element: Element) => {
  const id = element.getAttribute("id")
  const label = id ? element.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`) : element.closest("label")
  return label && !excluded(label) ? visibleText(label).trim() : ""
}

/** Text a role takes its name from, when nothing names it otherwise. */
const namedByContent = new Set([
  "link",
  "button",
  "heading",
  "cell",
  "columnheader",
  "option",
  "listitem",
  "label",
  "tab",
  "menuitem",
])

const nameOf = (element: Element, role: string) =>
  squash(
    element.getAttribute("aria-label") ||
      labelledBy(element) ||
      (element.tagName === "IMG" ? (element.getAttribute("alt") ?? "") : "") ||
      (role === "textbox" ||
      role === "checkbox" ||
      role === "radio" ||
      role === "combobox" ||
      role === "searchbox" ||
      role === "spinbutton" ||
      role === "slider"
        ? labelFor(element) || element.getAttribute("placeholder") || ""
        : "") ||
      (namedByContent.has(role) ? visibleText(element).trim() : "") ||
      element.getAttribute("title") ||
      "",
  )

const stateOf = (element: Element, role: string): ReadonlyArray<string> => {
  const states: Array<string> = []
  if (role === "heading") states.push(`level=${element.getAttribute("aria-level") ?? element.tagName.slice(1)}`)
  if (element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true") states.push("disabled")
  if (("checked" in element && element.checked === true) || element.getAttribute("aria-checked") === "true")
    states.push("checked")
  for (const name of ["expanded", "selected", "pressed", "invalid"]) {
    const value = element.getAttribute(`aria-${name}`)
    if (value !== null && value !== "false") states.push(value === "true" ? name : `${name}=${value}`)
  }
  const current = element.getAttribute("aria-current")
  if (current !== null && current !== "false") states.push(current === "true" ? "current" : `current=${current}`)
  if (element.hasAttribute("required")) states.push("required")
  if (element.tagName === "INPUT" && role === "textbox") states.push(`type=${element.getAttribute("type") ?? "text"}`)
  return states
}

const hidden = (element: Element) =>
  skipped.has(element.tagName.toUpperCase()) ||
  element.hasAttribute("hidden") ||
  element.getAttribute("aria-hidden") === "true" ||
  element.hasAttribute("data-adeptus-devtools") ||
  element.ownerDocument.defaultView?.getComputedStyle(element).display === "none"

// A selector can start the outline below a hidden ancestor.
const excluded = (root: Element) => {
  for (let node: Element | null = root; node; node = node.parentElement) {
    if (hidden(node)) return true
  }
  return false
}

// Descendants can override inherited visibility, unlike display: none.
const invisible = (element: Element) => {
  const visibility = element.ownerDocument.defaultView?.getComputedStyle(element).visibility
  return visibility === "hidden" || visibility === "collapse"
}

const visibleText = (element: Element): string => {
  const skipText = invisible(element)
  if (element.localName === "svg" && !skipText) {
    const title = element.querySelector(":scope > title")?.textContent?.trim()
    if (title) return title
  }
  let text = ""
  for (const child of element.childNodes) {
    if (child instanceof Element) {
      if (!hidden(child)) text += visibleText(child)
    } else if (!skipText && child.nodeType === 3) text += child.textContent
  }
  return text
}

/** The text an element holds directly, outside its child elements. */
const ownText = (element: Element) =>
  squash(
    Array.from(element.childNodes, (node) => (node.nodeType === 3 ? (node.textContent ?? "") : " ")).join(" "),
    120,
  )

export interface DomOutline {
  readonly outline: string
  readonly nodes: number
  readonly truncated: boolean
}

export const outline = (root: Element, maxNodes: number): DomOutline => {
  const lines: Array<string> = []
  let truncated = false
  const visit = (element: Element, depth: number) => {
    if (hidden(element) || element.localName === "svg") return
    if (invisible(element)) {
      for (const child of element.children) visit(child, depth)
      return
    }
    if (lines.length >= maxNodes) {
      truncated = true
      return
    }
    const role = roleOf(element)
    const indent = "  ".repeat(depth)
    if (role !== undefined) {
      const name = nameOf(element, role)
      const href = role === "link" ? ` ${element.getAttribute("href")}` : ""
      const states = stateOf(element, role)
      lines.push(
        `${indent}- ${role}${name ? ` "${name}"` : ""}${href}${states.length > 0 ? ` [${states.join(", ")}]` : ""}`,
      )
      // A name read from the content already says what its text says.
      if (namedByContent.has(role) && element.children.length === 0) return
    } else {
      const text = ownText(element)
      if (text) lines.push(`${indent}- text "${text}"`)
    }
    const next = role === undefined ? depth : depth + 1
    for (const child of element.children) visit(child, next)
  }
  if (!root.parentElement || !excluded(root.parentElement)) visit(root, 0)
  return { outline: lines.join("\n"), nodes: lines.length, truncated }
}
