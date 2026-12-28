import type { DocumentHead, HeadTag } from "../../screen/page/Head"
import { isSafeAttrName, jsonLdText, jsonLdType } from "../../screen/page/Head"

/** The document has only one title and one set of html attributes. For each of
 * these, the latest mounted outlet that contributes a value wins. Updating a
 * contribution keeps its position, removing it reveals the previous value. */
const shared = new WeakMap<Document, ReturnType<typeof makeShared>>()

const makeShared = (document: Document) => {
  const owners = new Map<symbol, DocumentHead>()
  const originals = new Map<string, string | null>()
  const html = document.documentElement
  let title: string | undefined

  const reconcile = () => {
    let nextTitle: string | undefined
    const attrs = new Map<string, string>()
    for (const head of owners.values()) {
      if (head.title !== undefined) nextTitle = head.title
      for (const [name, value] of Object.entries(head.htmlAttributes ?? {})) {
        if (value === undefined || value === false || !isSafeAttrName(name)) continue
        attrs.set(name.toLowerCase(), value === true ? "" : value)
      }
    }
    if (nextTitle !== undefined) {
      title ??= document.title
      if (document.title !== nextTitle) document.title = nextTitle
    } else if (title !== undefined) {
      if (document.title !== title) document.title = title
      title = undefined
    }
    for (const [name, original] of originals) {
      if (attrs.has(name)) continue
      if (original === null) html.removeAttribute(name)
      else html.setAttribute(name, original)
      originals.delete(name)
    }
    for (const [name, value] of attrs) {
      if (!originals.has(name)) originals.set(name, html.getAttribute(name))
      if (html.getAttribute(name) !== value) html.setAttribute(name, value)
    }
  }
  return { owners, reconcile, claimed: new WeakSet<Element>() }
}

/** A mount owns only its own tag nodes. A hydrating mount may claim unclaimed
 * server tags once, leaving both other mounts and ordinary head tags alone. */
export const ownDocumentHead = (document: Document, render?: string) => {
  const group = shared.get(document) ?? makeShared(document)
  shared.set(document, group)
  const owner = Symbol()
  group.owners.set(owner, {})
  const tags =
    render !== undefined
      ? Array.from(
          document.head.querySelectorAll("meta[data-router-head],link[data-router-head],script[data-router-head]"),
        ).filter((tag) => !group.claimed.has(tag) && tag.getAttribute("data-router-head") === render)
      : []
  for (const tag of tags) group.claimed.add(tag)

  const apply = (head: DocumentHead) => {
    if (!group.owners.has(owner)) return
    group.owners.set(owner, head)
    group.reconcile()

    let index = 0
    const tag = (name: "meta" | "link" | "script", attrs: HeadTag, text?: string) => {
      const there = tags[index]
      const kept = there?.localName === name
      const node = kept ? there : document.createElement(name)
      const wanted = new Map(
        Object.entries(attrs)
          .filter(([key]) => isSafeAttrName(key) && key.toLowerCase() !== "data-router-head")
          .map(([key, value]) => [key.toLowerCase(), value]),
      )
      for (const key of node.getAttributeNames()) {
        if (key !== "data-router-head" && !wanted.has(key)) node.removeAttribute(key)
      }
      for (const [key, value] of wanted) {
        if (node.getAttribute(key) !== value) node.setAttribute(key, value)
      }
      if (text !== undefined && node.textContent !== text) node.textContent = text
      // The browser acts on a tag as it enters the page: a preload with no `href` yet is an error.
      if (!kept) {
        node.setAttribute("data-router-head", render ?? "")
        group.claimed.add(node)
        if (there === undefined) document.head.append(node)
        else there.replaceWith(node)
        tags[index] = node
      }
      index++
    }
    for (const meta of head.meta ?? []) tag("meta", meta)
    for (const link of head.links ?? []) tag("link", link)
    for (const data of head.jsonLd ?? []) tag("script", { type: jsonLdType }, jsonLdText(data))
    for (const extra of tags.splice(index)) extra.remove()
  }

  const clear = () => {
    if (!group.owners.delete(owner)) return
    for (const node of tags.splice(0)) node.remove()
    group.reconcile()
    if (group.owners.size === 0) shared.delete(document)
  }
  return { apply, clear }
}
