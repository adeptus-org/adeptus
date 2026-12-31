/**
 * What a router is, as types: its options, its three faces (`Navigator` for app code,
 * `Drawing` for a renderer, `FirstScreenHost` for a server), `RouterOf`, the whole
 * router `Router.make` builds, and `NavigatorOf`, the face a `Router.Service` gives.
 */
import type { Context, Effect, Fiber, Option, Result, Scope, Stream } from "effect"
import type { Blocker } from "../Navigation"
import type { MatchId, ScreenId } from "../Ids"
import type { StoreShape } from "../store/Store"
import type { dataKeyOfMatch, redrawFailed } from "../cache/CacheKey"
import type { ViewKey } from "./reads/Addresses"
import type { ActionError, InvalidHref, NavigationAborted, RouteNotFound } from "../errors"
import type { Hydrate } from "./firstscreen/Shipped"
import type { FirstRedirect } from "./navigation/Redirects"
import type { Committed, DocumentLoad, LinkFailure, LinkState, OriginError, Pending, RouterState } from "./screen/State"
import type {
  ActionErrorOf,
  ActionFailureOf,
  ActionResultOf,
  AnyRoute,
  AsLayout,
  ErrorOf,
  IntentOf,
  RouteTree,
} from "../route/Route"

/** What `Router.make` builds a router from: the app's routes, and the entries a
 * server's render shipped for the first screen.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface RouterOptions<
  Rt extends AnyRoute = AnyRoute,
  Services = unknown,
  Reads = unknown,
  Layouts extends AnyRoute = AnyRoute,
> {
  /** The app's routes, each at its path (`Route.tree`). */
  readonly routes: RouteTree<Rt, Services, Reads, Layouts>
  /** Entries a server's render shipped (`ServerPayload.entries`): those the first
   * screen reads are put in the store as answers of the network, before it is
   * decided, so it is drawn from them at once. */
  readonly hydrate?: Hydrate
}

/** How a navigation enters the history: a new entry (`push`), in place of the current
 * one (`replace`), or `auto`, the default: in its place when it is to the address the
 * history is at already, as a new entry otherwise. */
export type NavigateHistory = "auto" | "push" | "replace"

/** What app code does with a router: read its state, move it, run its actions, and
 * reach the store it reads through. What a `Router.Service` gives whoever asks for it,
 * and nothing more: its renderer's face and its server's are services of their own.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Navigator<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>> {
  /** The tree it was made from: what matches and links its addresses. */
  readonly tree: Tree
  /** Reads the current state. All writes are owned by the router. */
  readonly state: Effect.Effect<RouterState<Rt>>
  readonly changes: Stream.Stream<RouterState<Rt>>
  /**
   * Navigates to `href` and waits until its screen is committed (`Committed`), or the
   * browser is left to load it as a document (`DocumentLoad`). It fails when the
   * navigation fails at its origin, or is aborted (Stop, a newer navigation).
   *
   * Interrupting it (a timeout, a fiber that ends) gives the navigation up while it is
   * still being decided: its guards and its wait for data stop, and the URL and the
   * screen stay as they were, as Stop leaves them. Once committed (an `immediate`
   * route's loading screen, or a screen whose data is here) it goes on, and the
   * interruption only stops the waiting.
   */
  readonly navigate: (
    href: string,
    options?: { readonly key?: string; readonly history?: NavigateHistory },
  ) => Effect.Effect<Committed | DocumentLoad, NavigationAborted | InvalidHref | OriginError<ErrorOf<Rt>>>
  /**
   * Warms `href` before anyone navigates there: runs its guards, reads its layouts' and
   * its page's data through the store (a fresh entry is not loaded again, a load in
   * flight is joined) and gets its views' code ready, without drawing anything or
   * moving the history. A navigation there then finds its data in the store. An
   * address that is not the router's, matches no route, or whose guards refuse or
   * redirect is left alone, and a failed load is the navigation's to tell.
   * Interrupting it stops the waiting: a load it started goes on for a short grace
   * period, which a navigation there joins, and is ended if none does.
   */
  readonly preload: (href: string) => Effect.Effect<void>
  readonly back: Effect.Effect<void>
  readonly forward: Effect.Effect<void>
  /** The address of the history's entry `delta` steps from this one (`-1`: where Back
   * goes), when it has one there that is this document's: what a link that closes a
   * page reads to go back to where the reader came from, and not to a fixed address. */
  readonly urlAt: (delta: number) => Effect.Effect<Option.Option<URL>>
  /** Loads the screen again from the network. */
  readonly reload: Effect.Effect<void>
  /**
   * Refuses the navigations `blocker` says to for as long as the scope lasts: unsaved
   * changes, say. It is asked synchronously, before anything of a navigation runs, with
   * where it goes (`Navigate`), or with `Unload` when the browser leaves the page by
   * itself (the tab closes, an address is typed), where only the browser's own prompt
   * can ask the reader. A refused `navigate` fails with `NavigationAborted` whose
   * `reason` is `"blocked"`; a refused link, form, Back or Forward leaves the URL
   * and the screen where they are. Fragments of the page, actions, redirects and the
   * navigation a saved action leads to are never asked. A Back the browser does not let
   * the page cancel goes on.
   */
  readonly block: (blocker: Blocker) => Effect.Effect<void, never, Scope.Scope>
  readonly submit: (
    href: string,
    formData: FormData,
    /** What sent it, for its state among `runs`: a button, say. */
    source?: unknown,
  ) => Effect.Effect<unknown, ActionError<ActionErrorOf<Rt>> | RouteNotFound>
  readonly act: <R extends Rt, K extends IntentOf<R>>(
    route: R,
    intent: K,
    href: string,
    fields?: Readonly<Record<string, string>>,
  ) => Effect.Effect<ActionResultOf<R, K>, ActionError<ActionFailureOf<R, K>> | RouteNotFound>
  readonly store: StoreShape
}

/** What a renderer asks of a router besides: the state inside a commit, what a link
 * and a resource show, and fibers that live as long as the screen.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Drawing<Rt extends AnyRoute> {
  /** The write capability of a mounted page or layout, for its renderer. */
  readonly [dataKeyOfMatch]: ViewKey
  /** Told by a renderer that a part of this screen it draws by itself threw: the screen,
   * if it is still on display, is drawn as its route's failure. */
  readonly [redrawFailed]: (error: unknown, screenId: ScreenId) => Effect.Effect<void>
  /** The state now, for a renderer that has to draw inside the commit. */
  readonly snapshot: () => RouterState<Rt>
  /** Observers cannot cause a successful commit to fail. */
  readonly subscribe: (listener: (state: RouterState<Rt>) => void) => () => void
  /** A renderer's synchronous drawing is part of the commit: it says whether it drew,
   * and a failure it gives fails the commit (as a defect of its navigation). */
  readonly subscribeRenderer: (render: (state: RouterState<Rt>) => Result.Result<void, unknown>) => () => void
  readonly link: <E>(
    state: { readonly pending: Pending | null; readonly linkFailure: LinkFailure<E> | null },
    href: string,
    key?: string,
  ) => LinkState<E>
  /** Re-read only the mounted resources bound to this query key. */
  readonly retryResource: (key: string) => Effect.Effect<void>
  /** A mounted layout or page sees application services and the Layers from
   * its ancestors through its own level. A past screen has no live context. */
  readonly servicesOf: (part: { readonly matchId: MatchId }) => Option.Option<Context.Context<never>>
  /** The app's own services: what a view of a state with no level is drawn with (a
   * route still loading, one that failed, an address no route has). */
  readonly services: Context.Context<never>
  readonly forScreen: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<Fiber.Fiber<A, E>>
  /** The state as it was once the journal's event `seq` was written: kept only while an
   * inspector (devtools) is attached, the last 500 of them. */
  readonly stateAt: (seq: number) => Option.Option<RouterState<Rt>>
}

/** What a host that renders the document's first screen (a server) waits for.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface FirstScreenHost {
  readonly firstScreen: Effect.Effect<void>
  /** Where a guard or a load led the first screen instead, and the status to answer with. */
  readonly redirected: () => FirstRedirect | null
}

/** A router: its three faces. Code that needs one face asks for that face alone. */
export interface Router<Rt extends AnyRoute, Tree extends RouteTree<Rt> = RouteTree<Rt>>
  extends Navigator<Rt, Tree>, Drawing<Rt>, FirstScreenHost {}

/** The tree describes route addresses. Router state also marks the routes mounted as layouts. */
export type RouterOf<Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute> = Router<
  Rt | AsLayout<Layouts>,
  RouteTree<Rt, Services, Reads, Layouts>
>

/** The face of a router over a tree that app code reads and moves: what `yield* Shop` gives. */
export type NavigatorOf<Rt extends AnyRoute, Services, Reads, Layouts extends AnyRoute> = Navigator<
  Rt | AsLayout<Layouts>,
  RouteTree<Rt, Services, Reads, Layouts>
>

/** The identity in the graph of the renderer's face (`Drawing`) of the router `Self`:
 * what its `Drawing` key is provided as.
 *
 * @since 0.2.0
 * @category Navigation
 */
export interface DrawingOf<in out Self> {
  readonly "~adeptus/router/Drawing": Self
}

/** The identity in the graph of the server's face (`FirstScreenHost`) of the router
 * `Self`: what its `FirstScreen` key is provided as.
 *
 * @since 0.2.0
 * @category Navigation
 */
export interface FirstScreenOf<in out Self> {
  readonly "~adeptus/router/FirstScreen": Self
}

/** What a router's Layer provides: its `Navigator` under its own class (`Self`), its
 * `Drawing` and its `FirstScreenHost` under the keys it carries.
 *
 * @since 0.2.0
 * @category Navigation
 */
export type Faces<Self> = Self | DrawingOf<Self> | FirstScreenOf<Self>
