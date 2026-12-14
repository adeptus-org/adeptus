import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import type { ActionResultOf, ActionStatus, AnyRoute, contractOf, FormContract, IntentOf, LinkStatus } from "../../core/route/Route"
import type { LinkStateOptions, PageInfo } from "./View"

/** A form as `FormAction.define` declares it, apart from any page: its contract, and the
 * codec of what it gives back. */
export interface DeclaredForm<S extends Schema.Top> {
  readonly [contractOf]: FormContract
  readonly success: S
}

export interface NavigatorGoOptions {
  readonly key?: string
  readonly history?: "auto" | "push" | "replace"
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

export class Navigator extends Context.Service<Navigator, NavigatorShape>()("adeptus/Navigator") {
  /** Inert navigator for SSR and isolated template tests: every navigation is a no-op. */
  static readonly none: Layer.Layer<Navigator> = Layer.succeed(Navigator, inertNavigator)
}

/**
 * Where the app's navigation is: none under way (`Idle`), or one to `href` that is
 * loading its data (`phase: "loading"`, the screen and the URL have not moved yet) or
 * drawing its screen (`phase: "committing"`). What a page-wide progress bar shows.
 */
export const NavigationStatus = Schema.Union([
  Schema.TaggedStruct("Idle", {}),
  Schema.TaggedStruct("Pending", { href: Schema.String, phase: Schema.Literals(["loading", "committing"]) }),
]).pipe(Schema.toTaggedUnion("_tag"))
export type NavigationStatus = typeof NavigationStatus.Type

export type ActionRef<R, K extends IntentOf<R>> = SubscriptionRef.SubscriptionRef<ActionStatus<ActionResultOf<R, K>>>

/**
 * Reactive router status exposed as `SubscriptionRef`s so `Page.component({ uses, follows })`
 * can render pending/error/succeeded form actions, loading links, and current page info
 * declaratively without imperative DOM mutation.
 */
export interface RouterStatusShape {
  /** Watch the selected route's action on the current path. */
  readonly action: <R extends AnyRoute, K extends IntentOf<R>>(route: R, intent: K) => ActionRef<R, K>
  /**
   * Watch a `FormAction.define` contract on the page shown: the latest run of the
   * action that a page or layout on screen declares with it, whatever its intent. Typed
   * by the contract alone, so a component drawn by the page that declares the form can
   * follow it without naming that page, whose type would then refer to itself:
   *
   * ```ts
   * const Feedback = Page.component({ uses: { status: RouterStatus }, follows: ({ status }) => ({ action: status.form(rename) }) },
   *   (_props: {}, _services, ui, { action }) => ui.el("p", { role: "status" }, action._tag === "Pending" ? "Saving…" : ""))
   * ```
   */
  readonly form: <S extends Schema.Top>(form: DeclaredForm<S>) => SubscriptionRef.SubscriptionRef<ActionStatus<S["Type"]>>
  /** Reactive status of a link to `href` (`Idle | Loading | Failed`). */
  readonly link: (href: string, options?: LinkStateOptions) => SubscriptionRef.SubscriptionRef<LinkStatus>
  /** Reactive info of the currently displayed page (`href`, `routeId`, `params`). */
  readonly page: SubscriptionRef.SubscriptionRef<PageInfo>
  /**
   * The navigation under way, whatever started it (a link, a form, Back, the app):
   * `Idle`, or `Pending` with its `href` and `phase`. A page-wide progress bar follows it:
   *
   * ```ts
   * const Progress = Page.component({ uses: { status: RouterStatus }, follows: ({ status }) => ({ nav: status.navigation }) },
   *   (_props: {}, _services, ui, { nav }) =>
   *     ui.el("div", { role: "progressbar", hidden: nav._tag === "Idle", "data-phase": nav._tag === "Pending" ? nav.phase : "" }))
   * ```
   */
  readonly navigation: SubscriptionRef.SubscriptionRef<NavigationStatus>
}

const idleAction: ActionStatus<never> = { _tag: "Idle" }
const idleLink: LinkStatus = { _tag: "Idle" }
const emptyPage: PageInfo = { href: "/", routeId: null, params: {} }
export const idleNavigation: NavigationStatus = NavigationStatus.cases.Idle.make({})

export const staticRouterStatus = (page: PageInfo = emptyPage): RouterStatusShape => {
  const linkRef = Effect.runSync(SubscriptionRef.make<LinkStatus>(idleLink))
  const pageRef = Effect.runSync(SubscriptionRef.make<PageInfo>(page))
  const navigationRef = Effect.runSync(SubscriptionRef.make<NavigationStatus>(idleNavigation))
  return {
    action: <A>() => Effect.runSync(SubscriptionRef.make<ActionStatus<A>>(idleAction)),
    form: <S extends Schema.Top>() => Effect.runSync(SubscriptionRef.make<ActionStatus<S["Type"]>>(idleAction)),
    link: () => linkRef,
    page: pageRef,
    navigation: navigationRef,
  }
}

export class RouterStatus extends Context.Service<RouterStatus, RouterStatusShape>()("adeptus/RouterStatus") {
  /** Static status for SSR and isolated template tests: actions and links stay `Idle`. */
  static readonly none: Layer.Layer<RouterStatus> = Layer.sync(RouterStatus, () => staticRouterStatus())
  /** Static status initialized with a server-rendered screen's `PageInfo`. */
  static readonly forPage = (page: PageInfo): Layer.Layer<RouterStatus> =>
    Layer.sync(RouterStatus, () => staticRouterStatus(page))
}

/** Built-in services always provided by `WebRouter` and `ServerRouter` to every view and head. */
export type BuiltinViewServices = Navigator | RouterStatus
