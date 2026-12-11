import { Effect, MutableRef, Option, Stream, SubscriptionRef } from "effect"
import type { Context } from "effect"
import { heldAfter } from "../../core/effect/refs"
import { aborted } from "../../core/effect/signals"
import type { RouteId } from "../../core/Ids"
import { pageInfoOf } from "../../renderer/view/View"
import { mergeHeads } from "../../screen/page/Head"
import type { AnyHeadPage, AnyHeadSpec, DocumentHead } from "../../screen/page/Head"
import type { DrawnRoute } from "../DomView"
import type { ScreenShown } from "../view/ViewStatus"

/**
 * Applies composed `DocumentHead` (`title`, `htmlAttributes`, `meta`, `links`) to a
 * browser `Document` on every screen change, and re-applies reactively when any
 * `SubscriptionRef` declared in `Page.head(..., { uses, follows }, ...)` changes.
 */
export interface DocumentHeadController {
  readonly sync: (screen: ScreenShown) => void
  readonly clear: () => void
}

interface ActiveHead {
  readonly spec: AnyHeadSpec
  readonly page: AnyHeadPage
  readonly services: Context.Context<never>
}

export const makeDocumentHead = (options: {
  readonly document: Document
  readonly base: () => URL
  readonly lookup: (routeId: RouteId) => Option.Option<DrawnRoute>
  readonly servicesOf: (part: { readonly params: object }) => Context.Context<never>
  readonly run: <A>(effect: Effect.Effect<A>) => void
}): DocumentHeadController => {
  const { document, base, lookup, servicesOf, run } = options
  const initialTitle = document.title
  let titleWritten = false
  // Original values of `<html>` attributes modified by the router (`null` if absent before).
  const ownedHtmlAttrs = new Map<string, string | null>()
  const activeFollow = MutableRef.make<AbortController | undefined>(undefined)

  const stopFollowing = () => {
    const current = MutableRef.get(activeFollow)
    if (current !== undefined) {
      current.abort()
      MutableRef.set(activeFollow, undefined)
    }
  }

  const restoreHtmlAttr = (name: string) => {
    const original = ownedHtmlAttrs.get(name)
    ownedHtmlAttrs.delete(name)
    if (original === undefined || original === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, original)
  }

  const apply = (head: DocumentHead) => {
    // 1. <title>
    if (head.title !== undefined) {
      if (document.title !== head.title) document.title = head.title
      titleWritten = true
    } else if (titleWritten) {
      if (document.title !== initialTitle) document.title = initialTitle
      titleWritten = false
    }

    // 2. <html ...> attributes
    const nextAttrs = head.htmlAttributes ?? {}
    for (const name of [...ownedHtmlAttrs.keys()]) {
      const value = nextAttrs[name]
      if (value === undefined || value === false) restoreHtmlAttr(name)
    }
    for (const [name, value] of Object.entries(nextAttrs)) {
      if (value === undefined || value === false) continue
      if (!ownedHtmlAttrs.has(name)) ownedHtmlAttrs.set(name, document.documentElement.getAttribute(name))
      const rendered = value === true ? "" : value
      if (document.documentElement.getAttribute(name) !== rendered) {
        document.documentElement.setAttribute(name, rendered)
      }
    }

    // 3. <meta> and <link> tags owned by the router
    const headEl = document.head
    if (headEl) {
      for (const existing of Array.from(headEl.querySelectorAll("[data-router-head]"))) existing.remove()
      for (const meta of head.meta ?? []) {
        const el = document.createElement("meta")
        for (const [k, v] of Object.entries(meta)) el.setAttribute(k, v)
        el.setAttribute("data-router-head", "")
        headEl.append(el)
      }
      for (const link of head.links ?? []) {
        const el = document.createElement("link")
        for (const [k, v] of Object.entries(link)) el.setAttribute(k, v)
        el.setAttribute("data-router-head", "")
        headEl.append(el)
      }
    }
  }

  const evaluateActive = (active: ReadonlyArray<ActiveHead>) => {
    if (active.length === 0) {
      apply({})
      return
    }
    apply(mergeHeads(active.map(({ spec, page, services }) => spec.evaluate(page, services))))
  }

  const sync = (screen: ScreenShown) => {
    stopFollowing()
    if (screen._tag !== "Ready") {
      apply({})
      return
    }
    const url = new URL(screen.href, base())
    const under = pageInfoOf(screen)
    const parts = [...screen.layouts, screen]
    const active: Array<ActiveHead> = []
    for (const part of parts) {
      const headSpec = Option.flatMap(lookup(part.routeId), (drawn) => drawn.head)
      for (const spec of Option.toArray(headSpec)) {
        active.push({
          spec,
          page: { data: part.data, params: part.params, search: part.search, url, href: screen.href, under },
          services: servicesOf(part),
        })
      }
    }
    evaluateActive(active)

    // Subscribe to any SubscriptionRefs followed by active heads.
    const followed = active.flatMap(({ spec, services }) => spec.refs(services))
    if (followed.length > 0) {
      const controller = new AbortController()
      MutableRef.set(activeFollow, controller)
      const unique = new Set(followed)
      for (const ref of unique) {
        const current = SubscriptionRef.getUnsafe(ref)
        run(Effect.raceFirst(
          Stream.runForEach(heldAfter(ref, current), () => Effect.sync(() => evaluateActive(active))),
          aborted(controller.signal),
        ))
      }
    }
  }

  const clear = () => {
    stopFollowing()
    apply({})
  }

  return { sync, clear }
}
