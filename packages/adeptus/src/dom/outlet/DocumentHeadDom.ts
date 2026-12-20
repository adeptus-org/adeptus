import { Effect, MutableRef, Option, Stream, SubscriptionRef } from "effect"
import type { Context } from "effect"
import { followAfter } from "../../renderer/view/Followers"
import { aborted } from "../../core/effect/signals"
import type { MatchId, RouteId } from "../../core/Ids"
import { screenHead } from "./ScreenHead"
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

export const makeDocumentHead = (options: {
  readonly document: Document
  readonly render: string | undefined
  readonly base: () => URL
  readonly lookup: (routeId: RouteId) => Option.Option<DrawnRoute>
  readonly servicesOf: (part: { readonly matchId: MatchId }) => Context.Context<never>
  readonly appServices: Context.Context<never>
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

  const sync = (screen: ScreenShown) => {
    stopFollowing()
    const url = new URL(screen.href, base())
    const { active, evaluate } = screenHead(screen, url, lookup, servicesOf, options.appServices)
    const refresh = () => apply(evaluate() ?? {})
    refresh()

    // Subscribe to any SubscriptionRefs followed by active heads.
    const followed = new Map(
      active.flatMap(({ spec, services }) => spec.refs(services).map((ref) => [ref, services] as const)),
    )
    if (followed.size > 0) {
      const controller = new AbortController()
      MutableRef.set(activeFollow, controller)
      for (const [ref, services] of followed) {
        const current = SubscriptionRef.getUnsafe(ref)
        const update = Effect.sync(() => {
          if (!controller.signal.aborted) refresh()
        })
        const changes = followAfter(services, ref, current, controller.signal, () => run(update))
        if (Option.isSome(changes)) {
          run(
            Effect.raceFirst(
              Stream.runForEach(changes.value, () => update),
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
