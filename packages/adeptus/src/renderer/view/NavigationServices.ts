import { Context, Effect, Layer, Option, Schema, SubscriptionRef } from "effect"
import type { Scope } from "effect"
import { LoadError } from "../../core/errors"
import { DataKey } from "../../core/Ids"
import type { Blocker } from "../../core/Navigation"
import {
  contractOf,
  type ActionFailureOf,
  type ActionResultOf,
  type ActionStatus,
  type AnyRoute,
  type FormContract,
  type IntentOf,
  type LinkStatus,
} from "../../core/route/Route"
import { OriginError } from "../../core/router/screen/State"
import type { LinkStateOptions, PageInfo } from "./View"

/** A form as `FormAction.define` declares it, apart from any page: its contract, and the
 * codec of what it gives back. */
export interface DeclaredForm<S extends Schema.Top, E extends Schema.Top = Schema.Top> {
  readonly [contractOf]: FormContract
  readonly success: S
  readonly error: E
}

export interface NavigatorGoOptions {
  readonly key?: string
  readonly history?: "auto" | "push" | "replace"
}

/**
 * Navigation as an Effect service available to every template component and element ref
 * rendered by `WebRouter` or `ServerRouter`. Lets event handlers (`on: { click, cancel, ... }`)
 * navigate declaratively without dropping down to `Page.ref` + `ViewTools`.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface NavigatorShape {
  readonly go: (href: string, options?: NavigatorGoOptions) => Effect.Effect<void>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  readonly urlAt: (delta: number) => Option.Option<URL>
  /** Refuses the navigations `blocker` says to while the scope lasts (`router.block`):
   * a component's own scope, for a form with unsaved changes. */
  readonly block: (blocker: Blocker) => Effect.Effect<void, never, Scope.Scope>
}

export const inertNavigator: NavigatorShape = {
  go: () => Effect.void,
  back: Effect.void,
  forward: Effect.void,
  urlAt: () => Option.none(),
  block: () => Effect.void,
}

/** Navigation as a service of the views: `go`, `back`, `forward`, `urlAt` and `block`,
 * for a component's event handlers. `WebRouter` and `ServerRouter` provide it to every
 * view; `Navigator.none` is an inert one for server rendering and tests.
 *
 * @since 0.1.0
 * @category Navigation
 * @example
 * ```ts
 * import { Page, Navigator } from "@adeptus/core/web"
 *
 * export const BackButton = Page.component({ uses: { nav: Navigator } }, (_props: {}, { nav }, ui) =>
 *   ui.el("button", { type: "button", on: { click: () => nav.back } }, "Back"))
 * ```
 */
export class Navigator extends /*#__PURE__*/ Context.Service<Navigator, NavigatorShape>()("adeptus/Navigator") {
  /** Inert navigator for SSR and isolated template tests: every navigation is a no-op. */
  static readonly none: Layer.Layer<Navigator> = /*#__PURE__*/ Layer.succeed(Navigator, inertNavigator)
}

/**
 * Where the app's navigation is: none under way (`Idle`), or one to `href` that is
 * loading its data (`phase: "loading"`, the screen and the URL have not moved yet) or
 * drawing its screen (`phase: "committing"`). What a page-wide progress bar shows.
 *
 * @since 0.2.0
 * @category Navigation
 */
export const NavigationStatus = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Idle", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Pending", {
    href: Schema.String,
    phase: /*#__PURE__*/ Schema.Literals(["loading", "committing"]),
  }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type NavigationStatus = typeof NavigationStatus.Type

/**
 * Whether the last navigation failed where it started, the screen left as it was: nothing
 * to say (`Idle`), or `Failed` with the `href` that did not open and the `error` of its
 * load, or of its views.
 *
 * @since 0.9.0
 * @category Navigation
 */
export const NavigationFailure = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Idle", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", { href: Schema.String, error: OriginError }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type NavigationFailure = typeof NavigationFailure.Type

/**
 * Whether the data on screen could be loaded again behind it: nothing to say (`Idle`),
 * or `Failed` with each query whose last refresh failed and is still drawn with what it
 * had. `key` is the query's (`Thread.keyOf(args)`), `error` what its load failed with.
 *
 * @since 0.7.1
 * @category Navigation
 */
export const RefreshStatus = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Idle", {}),
  /*#__PURE__*/ Schema.TaggedStruct("Failed", {
    failures: /*#__PURE__*/ Schema.NonEmptyArray(/*#__PURE__*/ Schema.Struct({ key: DataKey, error: LoadError })),
  }),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
export type RefreshStatus = typeof RefreshStatus.Type

export type ActionRef<R, K extends IntentOf<R>> = SubscriptionRef.SubscriptionRef<
  ActionStatus<ActionResultOf<R, K>, ActionFailureOf<R, K>>
>

/**
 * Reactive router status exposed as `SubscriptionRef`s so `Page.component({ uses, follows })`
 * can render pending/error/succeeded form actions, loading links, and current page info
 * declaratively without imperative DOM mutation.
 *
 * @since 0.1.0
 * @category Navigation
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
  readonly form: <S extends Schema.Top, E extends Schema.Top>(
    form: DeclaredForm<S, E>,
  ) => SubscriptionRef.SubscriptionRef<ActionStatus<S["Type"], E["Type"]>>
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
  /**
   * The last navigation that failed where it started, whatever started it: `Failed` until
   * the next one has passed its guards, when `navigation` becomes `Pending`. The link pressed says so by itself (`data-navigation="failed"`);
   * this also tells of a navigation from code, or of a link no longer on screen. A failure
   * shown at its destination (`screens.error`) is not here.
   *
   * ```ts
   * const Failure = Page.component({ uses: { status: RouterStatus }, follows: ({ status }) => ({ failure: status.failure }) },
   *   (_props: {}, _services, ui, { failure }) => ui.el("p", { hidden: failure._tag === "Idle" }, "That page could not be opened."))
   * ```
   */
  readonly failure: SubscriptionRef.SubscriptionRef<NavigationFailure>
  /**
   * What the page or its layouts still show although loading it again failed (after an
   * `invalidate`, a save, or stale data checked behind a navigation). The router keeps the
   * screen and does not retry: the app invalidates again when it chooses, which clears the
   * failure and loads only what is on screen. So does leaving the screen. A resource is not
   * here: its own state says `Failed`.
   *
   * ```ts
   * const Offline = Page.component({ uses: { status: RouterStatus }, follows: ({ status }) => ({ refresh: status.refresh }) },
   *   (_props: {}, _services, ui, { refresh }) =>
   *     ui.el("p", { role: "status" }, refresh._tag === "Failed" ? refresh.failures[0].error.message : ""))
   * ```
   */
  readonly refresh: SubscriptionRef.SubscriptionRef<RefreshStatus>
}

const idleLink: LinkStatus = { _tag: "Idle" }
const emptyPage: PageInfo = { href: "/", routeId: null, params: {} }
export const idleNavigation: NavigationStatus = NavigationStatus.cases.Idle.make({})
// Plain, so an app that never names the schema does not ship it.
export const idleRefresh: RefreshStatus = { _tag: "Idle" }
export const noFailure: NavigationFailure = { _tag: "Idle" }

/** What became of a form the request posted: the route and intent it was sent to, and
 * its status, as the screen drawn in answer to it shows. */
export interface Submitted {
  readonly route: AnyRoute
  readonly intent: string
  /** The `FormAction` contract the form was posted with: what `RouterStatus.form` follows. */
  readonly contract: FormContract
  readonly status: ActionStatus<unknown, unknown>
}

/**
 * A ref of one action's status, typed by the route and intent it follows. The router
 * keeps its runs, and the server what a request posted, untyped; one ref only ever
 * holds what that route's own action of that intent ended as, with its own result and
 * error, which is why the cast below holds.
 */
export const actionRefOf = <R extends AnyRoute, K extends IntentOf<R>>(
  ref: SubscriptionRef.SubscriptionRef<ActionStatus<unknown, unknown>>,
): ActionRef<R, K> => ref as unknown as ActionRef<R, K>

/** The status of a screen nobody acts on: actions idle (or, for the screen drawn in
 * answer to a posted form, that form's), links idle, the page given. Its refs are made
 * by the fiber that asks for it, without a fiber each: a server asks for two a document. */
export const staticRouterStatus = /*#__PURE__*/ Effect.fnUntraced(function* (
  page: PageInfo = emptyPage,
  submitted: Option.Option<Submitted> = Option.none(),
): Effect.fn.Return<RouterStatusShape> {
  const linkRef = yield* SubscriptionRef.make<LinkStatus>(idleLink)
  const pageRef = yield* SubscriptionRef.make<PageInfo>(page)
  const navigationRef = yield* SubscriptionRef.make<NavigationStatus>(idleNavigation)
  const failureRef = yield* SubscriptionRef.make<NavigationFailure>(noFailure)
  const refreshRef = yield* SubscriptionRef.make<RefreshStatus>(idleRefresh)
  const statusOf = (route: AnyRoute, intent: string): ActionStatus<unknown, unknown> =>
    Option.match(
      Option.filter(submitted, (posted) => posted.route === route && posted.intent === intent),
      {
        onNone: () => ({ _tag: "Idle" }),
        onSome: (posted) => posted.status,
      },
    )
  return {
    action: (route, intent) => actionRefOf(Effect.runSync(SubscriptionRef.make(statusOf(route, intent)))),
    // The posted form's status, when it was posted with this contract: what a refused
    // native form's page is drawn again with.
    form: <S extends Schema.Top, E extends Schema.Top>(form: DeclaredForm<S, E>) =>
      Effect.runSync(
        SubscriptionRef.make(
          Option.match(
            Option.filter(submitted, (posted) => posted.contract === form[contractOf]),
            {
              onNone: (): ActionStatus<S["Type"], E["Type"]> => ({ _tag: "Idle" }),
              // The server decoded the posted status with this contract's own schemas.
              onSome: (posted) => posted.status as ActionStatus<S["Type"], E["Type"]>,
            },
          ),
        ),
      ),
    link: () => linkRef,
    page: pageRef,
    navigation: navigationRef,
    failure: failureRef,
    refresh: refreshRef,
  }
})

/** The router's status as a service of the views: each action's and form's latest run,
 * each link's status, the page shown, the navigation under way, the last that failed and the refresh of what
 * is on screen, as `SubscriptionRef`s a component follows. `WebRouter` and `ServerRouter` provide it to
 * every view; `RouterStatus.none` and `RouterStatus.forPage` are static ones.
 *
 * @since 0.1.0
 * @category Navigation
 * @example
 * ```ts
 * import { Page, RouterStatus } from "@adeptus/core/web"
 *
 * export const Progress = Page.component({
 *   uses: { status: RouterStatus },
 *   follows: ({ status }) => ({ nav: status.navigation }),
 * }, (_props: {}, _services, ui, { nav }) =>
 *   ui.el("div", { role: "progressbar", hidden: nav._tag === "Idle" }))
 * ```
 */
export class RouterStatus
  extends /*#__PURE__*/ Context.Service<RouterStatus, RouterStatusShape>()("adeptus/RouterStatus")
{
  /** Static status for SSR and isolated template tests: actions and links stay `Idle`. */
  static readonly none: Layer.Layer<RouterStatus> = /*#__PURE__*/ Layer.effect(
    RouterStatus,
    /*#__PURE__*/ staticRouterStatus(),
  )
  /** Static status initialized with a server-rendered screen's `PageInfo`. */
  static readonly forPage = (page: PageInfo): Layer.Layer<RouterStatus> =>
    Layer.effect(RouterStatus, staticRouterStatus(page))
}

/** Built-in services always provided by `WebRouter` and `ServerRouter` to every view and head.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type BuiltinViewServices = Navigator | RouterStatus
