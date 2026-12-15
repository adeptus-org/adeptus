import { Context, Effect, Equal, Option, SubscriptionRef } from "effect"
import { synchronously } from "../../core/effect/synchronous"
import type { AnyRoute, LinkStatus } from "../../core/route/Route"
import { actionRefs } from "./ActionRefs"
import type { Router } from "../../core/router/Router"
import type { RouterState } from "../../core/router/screen/State"
import { Followers } from "../../renderer/view/Followers"
import { idleNavigation, Navigator, RouterStatus } from "../../renderer/view/NavigationServices"
import type { NavigationStatus } from "../../renderer/view/NavigationServices"
import type { LinkStateOptions, PageInfo } from "../../renderer/view/View"
import { pageInfoOf } from "../../renderer/view/View"
import { linkStatus } from "./ViewStatus"

type ObservedRouter<Rt extends AnyRoute> = Pick<
  Router<Rt>,
  "tree" | "navigate" | "back" | "forward" | "urlAt" | "block" | "link" | "snapshot"
>

/** A link's ref as handed out: what it said last, and how many follow it now. */
interface LinkEntry {
  readonly cacheKey: string
  readonly to: string
  readonly key: string | undefined
  readonly ref: SubscriptionRef.SubscriptionRef<LinkStatus>
  lastStatus: LinkStatus
  holders: number
}

/** What a link's status is read from: a state that leaves these as they were leaves
 * every link as it was. */
interface LinkInputs {
  readonly pending: unknown
  readonly linkFailure: unknown
  readonly href: string
}

/** The navigation under way in a state: the one its origin says is loading or
 * drawing, or the one still waiting for its data; none once it settled or failed. */
const navigationOf = (state: Pick<RouterState<AnyRoute>, "origin" | "pending">): NavigationStatus => {
  const origin = state.origin
  if (origin !== null && origin.phase !== "failed") {
    return { _tag: "Pending", href: origin.href, phase: origin.phase === "pending" ? "loading" : "committing" }
  }
  if (state.pending !== null) return { _tag: "Pending", href: state.pending.href, phase: "loading" }
  return idleNavigation
}

/**
 * Builds the built-in `Navigator` and `RouterStatus` services for a mounted browser `Outlet`.
 * `sync(state)` updates only the `SubscriptionRef`s whose values actually changed.
 *
 * A link's ref is kept only while something on screen follows it (`Followers`): the
 * last follower gone, it is let go. A ref handed out and never followed is let go at
 * the next state that moves links. A follower may still come after that: the ref is
 * then kept again, and brought to the link's status first.
 */
export function makeRouterServices<Rt extends AnyRoute>(router: ObservedRouter<Rt>, base: () => URL) {
  const initial = router.snapshot()
  const pageRef = Effect.runSync(SubscriptionRef.make<PageInfo>(pageInfoOf(initial.screen)))
  let lastPage = pageInfoOf(initial.screen)
  const navigationRef = Effect.runSync(SubscriptionRef.make(navigationOf(initial)))

  const actions = actionRefs(router.tree, router.snapshot, base)
  /** The ref each link is handed out as, by its href and key. */
  const links = new Map<string, LinkEntry>()
  /** Each link ref kept up to date: those of `links`, and any followed again after it was let go. */
  const kept = new Set<LinkEntry>()
  // A ref handed out may never be followed: finding its entry from the ref must not
  // keep either alive once nobody holds the ref.
  const entries = new WeakMap<object, LinkEntry>()
  const inputsOf = (state: RouterState<Rt>): LinkInputs => ({
    pending: state.pending,
    linkFailure: state.linkFailure,
    href: state.screen.href,
  })
  let lastInputs = inputsOf(initial)

  const readLink = (state: RouterState<Rt>, to: string, key?: string): LinkStatus =>
    linkStatus(router.link(state, to, key))

  /** Says the link's status in `state`, when it is not what its ref holds. */
  const refresh = (entry: LinkEntry, state: RouterState<Rt>) => {
    const next = readLink(state, entry.to, entry.key)
    if (Equal.equals(entry.lastStatus, next)) return
    entry.lastStatus = next
    Effect.runSync(SubscriptionRef.set(entry.ref, next))
  }

  const letGo = (entry: LinkEntry) => {
    kept.delete(entry)
    if (links.get(entry.cacheKey) === entry) links.delete(entry.cacheKey)
  }

  const followers = Followers.of({
    hold: (ref, until) => {
      const entry = entries.get(ref)
      if (entry === undefined || until.aborted) return
      entry.holders++
      if (!kept.has(entry)) {
        kept.add(entry)
        if (!links.has(entry.cacheKey)) links.set(entry.cacheKey, entry)
        refresh(entry, router.snapshot())
      }
      until.addEventListener(
        "abort",
        () => {
          entry.holders--
          if (entry.holders === 0) letGo(entry)
        },
        { once: true },
      )
    },
  })

  const navigator = {
    go: (href: string, options?: Parameters<ObservedRouter<Rt>["navigate"]>[1]) =>
      Effect.ignore(router.navigate(href, options)),
    back: router.back,
    forward: router.forward,
    // Read where a view draws, synchronously: the history reads it at once.
    urlAt: (delta: number) => synchronously(router.urlAt(delta), () => Option.none()),
    block: router.block,
  }

  const status = {
    page: pageRef,
    navigation: navigationRef,
    action: actions.observe,
    form: actions.observeForm,
    link: (href: string, options?: LinkStateOptions): SubscriptionRef.SubscriptionRef<LinkStatus> => {
      const cacheKey = `${options?.key ?? ""}\0${href}`
      const found = links.get(cacheKey)
      if (found !== undefined) return found.ref
      const current = readLink(router.snapshot(), href, options?.key)
      const entry: LinkEntry = {
        cacheKey,
        to: href,
        key: options?.key,
        ref: Effect.runSync(SubscriptionRef.make(current)),
        lastStatus: current,
        holders: 0,
      }
      links.set(cacheKey, entry)
      kept.add(entry)
      entries.set(entry.ref, entry)
      return entry.ref
    },
  }

  const context = Context.make(Navigator, navigator).pipe(
    Context.add(RouterStatus, status),
    Context.add(Followers, followers),
  )

  const sync = (state: RouterState<Rt>) => {
    const nextPage = pageInfoOf(state.screen)
    if (!Equal.equals(lastPage, nextPage)) {
      lastPage = nextPage
      Effect.runSync(SubscriptionRef.set(pageRef, nextPage))
    }
    const navigation = navigationOf(state)
    if (!Equal.equals(SubscriptionRef.getUnsafe(navigationRef), navigation))
      Effect.runSync(SubscriptionRef.set(navigationRef, navigation))
    actions.sync(state)
    // A link reads only the pending navigation, the last one that failed, and the
    // address it is resolved against: a state that moves none of them moves no link.
    const inputs = inputsOf(state)
    if (
      inputs.pending === lastInputs.pending &&
      inputs.linkFailure === lastInputs.linkFailure &&
      inputs.href === lastInputs.href
    )
      return
    lastInputs = inputs
    for (const entry of Array.from(kept)) {
      if (entry.holders === 0) letGo(entry)
      else refresh(entry, state)
    }
  }

  return { context, sync }
}
