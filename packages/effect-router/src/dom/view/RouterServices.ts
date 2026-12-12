import { Context, Effect, Equal, Option, SubscriptionRef } from "effect"
import type { RunId } from "../../core/Ids"
import type { ActionStatus, AnyRoute, LinkStatus } from "../../core/route/Route"
import { actionKeyOf } from "../../core/router/reads/Addresses"
import type { Router } from "../../core/router/Router"
import type { RouterState } from "../../core/router/screen/State"
import { Navigator, RouterStatus } from "../../renderer/view/NavigationServices"
import type { LinkStateOptions, PageInfo } from "../../renderer/view/View"
import { pageInfoOf } from "../../renderer/view/View"
import { actionStatus, linkStatus } from "./ViewStatus"

type ObservedRouter<Rt extends AnyRoute> = Pick<
  Router<Rt>,
  "navigate" | "back" | "forward" | "urlAt" | "link" | "snapshot"
>

const erased = <Rt extends AnyRoute>(state: RouterState<Rt>): typeof RouterState.Type => state

interface ActionEntry {
  readonly ref: SubscriptionRef.SubscriptionRef<ActionStatus>
  lastRunId: RunId | null
  lastStatus: ActionStatus
}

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

  const actions = new Map<string, ActionEntry>()
  const links = new Map<string, LinkEntry>()

  const readAction = (state: RouterState<Rt>, intent: string) => {
    const run = Option.fromNullishOr(erased(state).actions[actionKeyOf(new URL(state.screen.href, base()), intent)])
    return {
      runId: Option.getOrNull(Option.map(run, (r) => r.id)),
      status: actionStatus(run),
    }
  }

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
    action: (intent: string): SubscriptionRef.SubscriptionRef<ActionStatus> => {
      let entry = actions.get(intent)
      if (!entry) {
        const current = readAction(router.snapshot(), intent)
        entry = {
          ref: Effect.runSync(SubscriptionRef.make(current.status)),
          lastRunId: current.runId,
          lastStatus: current.status,
        }
        actions.set(intent, entry)
      }
      return entry.ref
    },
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
    for (const [intent, entry] of actions) {
      const next = readAction(state, intent)
      if (next.runId !== entry.lastRunId || !Equal.equals(entry.lastStatus, next.status)) {
        entry.lastRunId = next.runId
        entry.lastStatus = next.status
        Effect.runSync(SubscriptionRef.set(entry.ref, next.status))
      }
    }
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
