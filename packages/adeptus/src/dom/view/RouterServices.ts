import { Context, Effect, Equal, SubscriptionRef } from "effect"
import type { AnyRoute, LinkStatus } from "../../core/route/Route"
import { actionRefs } from "./ActionRefs"
import type { Router } from "../../core/router/Router"
import type { RouterState } from "../../core/router/screen/State"
import { Navigator, RouterStatus } from "../../renderer/view/NavigationServices"
import type { LinkStateOptions, PageInfo } from "../../renderer/view/View"
import { pageInfoOf } from "../../renderer/view/View"
import { linkStatus } from "./ViewStatus"

type ObservedRouter<Rt extends AnyRoute> = Pick<
  Router<Rt>,
  "tree" | "navigate" | "back" | "forward" | "urlAt" | "link" | "snapshot"
>

interface LinkEntry {
  readonly to: string
  readonly key: string | undefined
  readonly ref: SubscriptionRef.SubscriptionRef<LinkStatus>
  lastStatus: LinkStatus
}

/**
 * Builds the built-in `Navigator` and `RouterStatus` services for a mounted browser `Outlet`.
 * `sync(state)` updates only the `SubscriptionRef`s whose values actually changed.
 */
export function makeRouterServices<Rt extends AnyRoute>(router: ObservedRouter<Rt>, base: () => URL) {
  const initial = router.snapshot()
  const pageRef = Effect.runSync(SubscriptionRef.make<PageInfo>(pageInfoOf(initial.screen)))
  let lastPage = pageInfoOf(initial.screen)

  const actions = actionRefs(router.tree, router.snapshot, base)
  const links = new Map<string, LinkEntry>()

  const readLink = (state: RouterState<Rt>, to: string, key?: string): LinkStatus =>
    linkStatus(router.link(state, to, key))

  const navigator = {
    go: (href: string, options?: Parameters<ObservedRouter<Rt>["navigate"]>[1]) =>
      Effect.ignore(router.navigate(href, options)),
    back: router.back,
    forward: router.forward,
    urlAt: router.urlAt,
  }

  const status = {
    page: pageRef,
    action: actions.observe,
    link: (href: string, options?: LinkStateOptions): SubscriptionRef.SubscriptionRef<LinkStatus> => {
      const cacheKey = `${options?.key ?? ""}\0${href}`
      let entry = links.get(cacheKey)
      if (!entry) {
        const current = readLink(router.snapshot(), href, options?.key)
        entry = {
          to: href,
          key: options?.key,
          ref: Effect.runSync(SubscriptionRef.make(current)),
          lastStatus: current,
        }
        links.set(cacheKey, entry)
      }
      return entry.ref
    },
  }

  const context = Context.merge(Context.make(Navigator, navigator), Context.make(RouterStatus, status))

  const sync = (state: RouterState<Rt>) => {
    const nextPage = pageInfoOf(state.screen)
    if (!Equal.equals(lastPage, nextPage)) {
      lastPage = nextPage
      Effect.runSync(SubscriptionRef.set(pageRef, nextPage))
    }
    actions.sync(state)
    for (const entry of links.values()) {
      const next = readLink(state, entry.to, entry.key)
      if (!Equal.equals(entry.lastStatus, next)) {
        entry.lastStatus = next
        Effect.runSync(SubscriptionRef.set(entry.ref, next))
      }
    }
  }

  return { context, sync }
}
