import { Effect, MutableRef, Option, Stream, SubscriptionRef } from "effect"
import type { Context } from "effect"
import { followAfter } from "../../renderer/view/Followers"
import { aborted } from "../../core/effect/signals"
import type { MatchId, RouteId } from "../../core/Ids"
import { pageInfoOf } from "../../renderer/view/View"
import { mergeHeads } from "../../screen/page/Head"
import type { AnyHeadPage, AnyHeadSpec } from "../../screen/page/Head"
import type { DrawnRoute } from "../DomView"
import { ownDocumentHead } from "./HeadOwnership"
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
  readonly render: string | undefined
  readonly base: () => URL
  readonly lookup: (routeId: RouteId) => Option.Option<DrawnRoute>
  readonly servicesOf: (part: { readonly matchId: MatchId }) => Context.Context<never>
  readonly run: <A>(effect: Effect.Effect<A>) => void
}): DocumentHeadController => {
  const { document, base, lookup, servicesOf, run } = options
  const { apply, clear: release } = ownDocumentHead(document, options.render)
  const activeFollow = MutableRef.make<AbortController | undefined>(undefined)

  const stopFollowing = () => {
    const current = MutableRef.get(activeFollow)
    if (current !== undefined) {
      current.abort()
      MutableRef.set(activeFollow, undefined)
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
      if (Option.isSome(headSpec)) {
        active.push({
          spec: headSpec.value,
          page: { data: part.data, params: part.params, search: part.search, url, href: screen.href, under },
          services: servicesOf(part),
        })
      }
    }
    evaluateActive(active)

    // Subscribe to any SubscriptionRefs followed by active heads.
    const followed = new Map(
      active.flatMap(({ spec, services }) => spec.refs(services).map((ref) => [ref, services] as const)),
    )
    if (followed.size > 0) {
      const controller = new AbortController()
      MutableRef.set(activeFollow, controller)
      for (const [ref, services] of followed) {
        const current = SubscriptionRef.getUnsafe(ref)
        const evaluate = Effect.sync(() => {
          if (!controller.signal.aborted) evaluateActive(active)
        })
        const changes = followAfter(services, ref, current, controller.signal, () => run(evaluate))
        if (Option.isSome(changes)) {
          run(
            Effect.raceFirst(
              Stream.runForEach(changes.value, () => evaluate),
              aborted(controller.signal),
            ),
          )
        }
      }
    }
  }

  const clear = () => {
    stopFollowing()
    release()
  }

  return { sync, clear }
}
