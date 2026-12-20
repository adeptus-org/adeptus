import { Context, Option } from "effect"
import { LoadDefect } from "../../core/errors"
import type { MatchId } from "../../core/Ids"
import { pageInfoOf } from "../../renderer/view/View"
import { mergeHeads } from "../../screen/page/Head"
import type { AnyHeadPage, AnyHeadSpec, DocumentHead } from "../../screen/page/Head"
import type { Lookup, ScreenData } from "./OutletPlan"

const failed = { title: "This page could not be opened" }
export const fallbackHeads: Record<ScreenData["_tag"], DocumentHead | undefined> = {
  Ready: undefined,
  Loading: undefined,
  NotFound: { title: "Page not found" },
  Failed: failed,
  Invalid: failed,
}

interface ActiveHead {
  readonly spec: AnyHeadSpec
  readonly page: AnyHeadPage
  readonly services: Context.Context<never>
}

/** Compose the same branch for a document, a navigation and each reactive update. */
export const screenHead = (
  screen: ScreenData,
  url: URL,
  lookup: Lookup,
  servicesOf: (part: { readonly matchId: MatchId }) => Context.Context<never>,
  appServices: Context.Context<never>,
) => {
  const active: Array<ActiveHead> = []
  const fallback = fallbackHeads[screen._tag]
  if (screen._tag === "Ready" || screen._tag === "Failed") {
    const shared = { url, href: screen.href, under: pageInfoOf(screen) }
    const parts = screen._tag === "Ready" ? [...screen.layouts, screen] : screen.layouts
    for (const part of parts) {
      const spec = Option.flatMap(lookup(part.routeId), (drawn) => drawn.head)
      if (Option.isSome(spec)) {
        active.push({
          spec: spec.value,
          page: { ...shared, _tag: "Ready", data: part.data, params: part.params, search: part.search },
          services: servicesOf(part),
        })
      }
    }
    if (screen._tag === "Failed" && screen.error._tag !== "ViewUnavailable") {
      const spec = Option.flatMap(lookup(screen.routeId), (drawn) => drawn.head)
      // A failed level has no match of its own. Only its surviving ancestors are mounted.
      const parent = screen.layouts.at(-1)
      const services = parent === undefined ? appServices : servicesOf(parent)
      if (
        Option.isSome(spec) &&
        Object.values(spec.value.uses ?? {}).every((key) => Option.isSome(Context.getOption(services, key)))
      ) {
        const error = screen.error._tag === "LoadDefect" ? LoadDefect.fromServer(screen.routeId) : screen.error
        active.push({
          spec: spec.value,
          page: { ...shared, _tag: "Failed", error, params: screen.params, search: screen.search },
          services,
        })
      }
    }
  }
  const evaluate = () => {
    const heads = active.map(({ spec, page, services }) => spec.evaluate(page, services))
    // A layout title must not mask the failure. Only the failed route can replace it.
    if (fallback && (active.at(-1)?.page._tag !== "Failed" || heads.at(-1)?.title === undefined)) heads.push(fallback)
    return heads.length === 0 ? undefined : mergeHeads(heads)
  }
  return { active, evaluate }
}
