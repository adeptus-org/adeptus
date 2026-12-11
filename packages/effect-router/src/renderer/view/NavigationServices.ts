import { Context, Effect, Layer, Option, SubscriptionRef } from "effect"
import type { ActionStatus, LinkStatus } from "../../core/route/Route"
import type { LinkStateOptions, PageInfo } from "./View"

export interface NavigatorGoOptions {
  readonly key?: string
  readonly history?: "push" | "replace"
}

/**
 * Navigation as an Effect service available to every template component and element ref
 * rendered by `WebRouter` or `ServerRouter`. Lets event handlers (`on: { click, cancel, ... }`)
 * navigate declaratively without dropping down to `Page.ref` + `ViewTools`.
 */
export interface NavigatorShape {
  readonly go: (href: string, options?: NavigatorGoOptions) => Effect.Effect<void>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  readonly urlAt: (delta: number) => Option.Option<URL>
}

export const inertNavigator: NavigatorShape = {
  go: () => Effect.void,
  back: Effect.void,
  forward: Effect.void,
  urlAt: () => Option.none(),
}

export class Navigator extends Context.Service<Navigator, NavigatorShape>()("effect-router/Navigator") {
  /** Inert navigator for SSR and isolated template tests: every navigation is a no-op. */
  static readonly none: Layer.Layer<Navigator> = Layer.succeed(Navigator, inertNavigator)
}

/**
 * Reactive router status exposed as `SubscriptionRef`s so `Page.component({ uses, follows })`
 * can render pending/error/succeeded form actions, loading links, and current page info
 * declaratively without imperative DOM mutation.
 */
export interface RouterStatusShape {
  /** Reactive status of the current page's action for `intent` (`Idle | Pending | Succeeded | Failed`). */
  readonly action: (intent: string) => SubscriptionRef.SubscriptionRef<ActionStatus>
  /** Reactive status of a link to `href` (`Idle | Loading | Failed`). */
  readonly link: (href: string, options?: LinkStateOptions) => SubscriptionRef.SubscriptionRef<LinkStatus>
  /** Reactive info of the currently displayed page (`href`, `routeId`, `params`). */
  readonly page: SubscriptionRef.SubscriptionRef<PageInfo>
}

const idleAction: ActionStatus = { _tag: "Idle" }
const idleLink: LinkStatus = { _tag: "Idle" }
const emptyPage: PageInfo = { href: "/", routeId: undefined, params: {} }

export const staticRouterStatus = (page: PageInfo = emptyPage): RouterStatusShape => {
  const actionRef = Effect.runSync(SubscriptionRef.make<ActionStatus>(idleAction))
  const linkRef = Effect.runSync(SubscriptionRef.make<LinkStatus>(idleLink))
  const pageRef = Effect.runSync(SubscriptionRef.make<PageInfo>(page))
  return {
    action: () => actionRef,
    link: () => linkRef,
    page: pageRef,
  }
}

export class RouterStatus extends Context.Service<RouterStatus, RouterStatusShape>()("effect-router/RouterStatus") {
  /** Static status for SSR and isolated template tests: actions and links stay `Idle`. */
  static readonly none: Layer.Layer<RouterStatus> = Layer.sync(RouterStatus, () => staticRouterStatus())
  /** Static status initialized with a server-rendered screen's `PageInfo`. */
  static readonly forPage = (page: PageInfo): Layer.Layer<RouterStatus> =>
    Layer.sync(RouterStatus, () => staticRouterStatus(page))
}

/** Built-in services always provided by `WebRouter` and `ServerRouter` to every view and head. */
export type BuiltinViewServices = Navigator | RouterStatus
