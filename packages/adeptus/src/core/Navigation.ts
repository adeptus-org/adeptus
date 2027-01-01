import { Context, Effect, Match, Option, Schema, Scope } from "effect"

/**
 * The history the router moves through, as an Effect service port: what the core asks
 * of it, and nothing of how it is kept. Its Layers live in `navigation/`: the browser's
 * Navigation API (`navigation/browser/Browser`) and an array in memory
 * (`navigation/Memory`), for tests and a server.
 */

/** How a navigation moves the history: to a new entry (`push`), in place of the
 * current one (`replace`), to the same entry again (`reload`), or to another entry
 * of it (`traverse`: Back and Forward).
 *
 * @since 0.1.0
 * @category Navigation
 */
export const NavigationKind = /*#__PURE__*/ Schema.Literals(["push", "replace", "reload", "traverse"])
export type NavigationKind = typeof NavigationKind.Type

/** Which entry of the history is the current one: a new one for every push and
 * every replace, even at the same address. The history mints it; the router only
 * compares it.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const EntryId = /*#__PURE__*/ Schema.String.pipe(/*#__PURE__*/ Schema.brand("EntryId"))
export type EntryId = typeof EntryId.Type

/** A flag of `RouterInfo` the history may leave out: false when it does, read back or made. */
const flag = () =>
  Schema.Boolean.pipe(
    /*#__PURE__*/ Schema.withConstructorDefault(Effect.succeed(false)),
    /*#__PURE__*/ Schema.withDecodingDefault(Effect.succeed(false)),
  )

/** What the router puts in each navigation it starts, and reads back from it. The
 * history carries its encoded form, with every field optional; read back from a history
 * any code may write to, it is decoded once, where the history reads it, into this
 * value, whose fields are all there. `RouterInfo.make` makes one, each field left out
 * at its default.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const RouterInfo = /*#__PURE__*/ Schema.Struct({
  /** The navigation started by `router.navigate`, so that its result can be told. */
  token: /*#__PURE__*/ Schema.OptionFromOptional(Schema.String).pipe(
    /*#__PURE__*/ Schema.withConstructorDefault(Effect.succeed(Option.none())),
  ),
  /** Tells apart two links to the same address, for the feedback each shows. */
  key: /*#__PURE__*/ Schema.OptionFromOptionalNullOr(Schema.String).pipe(
    /*#__PURE__*/ Schema.withConstructorDefault(Effect.succeed(Option.none())),
  ),
  /** How many redirects (a guard's, a load's, an action's) led here: a chain of them
   * is cut, never looped. */
  redirects: /*#__PURE__*/ Schema.Number.pipe(
    /*#__PURE__*/ Schema.withConstructorDefault(Effect.succeed(0)),
    /*#__PURE__*/ Schema.withDecodingDefault(Effect.succeed(0)),
  ),
  /** A successful POST led here. Read this destination after the write. */
  afterAction: /*#__PURE__*/ flag(),
  /** A save without named targets revalidates the destination's nested reads too. */
  revalidateInputs: /*#__PURE__*/ Schema.optionalKey(Schema.Boolean),
  /** `router.navigate` asked the blockers (`Navigation.block`) already, and they let it through. */
  unblocked: /*#__PURE__*/ flag(),
})
export type RouterInfo = typeof RouterInfo.Type

/** The router's info as a history carries it: every field optional.
 *
 * @since 0.2.0
 * @category Navigation
 */
export type EncodedRouterInfo = typeof RouterInfo.Encoded

/** Whether the navigation was led to its address by the router: by a redirect, or
 * after a successful action.
 *
 * @since 0.2.0
 * @category Navigation
 */
export const isLed = (info: RouterInfo): boolean => info.redirects > 0 || info.afterAction

/** A navigation the router is asked to decide.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const NavigationRequest = /*#__PURE__*/ Schema.Struct({
  url: /*#__PURE__*/ Schema.instanceOf(URL),
  kind: NavigationKind,
  /** True while the URL has not moved: the navigation can still be cancelled and
   * leave the user where they were. False for Back, Forward and reload. */
  deferred: Schema.Boolean,
  formData: /*#__PURE__*/ Schema.Option(/*#__PURE__*/ Schema.instanceOf(FormData)),
  info: RouterInfo,
  /** The key of what started it (a link's), if any. */
  key: /*#__PURE__*/ Schema.Option(Schema.String),
  /** What started it, as the history has it (on the web, the link or the form's
   * submitter; `null` when nothing did). Opaque to the core, which only hands it on. */
  source: Schema.Unknown,
  /** The state of the entry being navigated to: for Back and Forward, what was saved there. */
  entryState: Schema.Unknown,
  /** The first screen of the document: nothing moved to it, so it is shown as it is.
   * False for every navigation after it. */
  initial: Schema.Boolean,
})
export type NavigationRequest = typeof NavigationRequest.Type

/** The router's decision to cancel a navigation: the URL and the history stay as they
 * are. The one decision that is data (`Decision`).
 *
 * @since 0.1.0
 * @category Navigation
 */
export const Cancel = /*#__PURE__*/ Schema.TaggedStruct("Cancel", {})
/** Only a render can say whether it kept the mounted screen. Another
 * navigation can publish between the decision and the history's commit.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const CommitOutcome = /*#__PURE__*/ Schema.Literals(["reused", "replaced", "superseded"])
export type CommitOutcome = typeof CommitOutcome.Type

/** The router's decision to commit a navigation: the history moves its URL and runs
 * `render`, which draws the screen and says what became of the one mounted.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Commit {
  readonly _tag: "Commit"
  readonly render: Effect.Effect<CommitOutcome>
  /** Told instead of `render` when the history never commits what was decided: a
   * navigation aborted between its decision and its commit. */
  readonly abandon: Effect.Effect<void>
}
/**
 * The navigation leads to another address: a guard's redirect, or a load's. The router
 * says where; how it gets there is the history's, which knows what it holds. `again`
 * is the way every history has: the navigation to `to` made anew, in place of this one,
 * which is then as good as cancelled. A history that can carry the redirect out inside
 * the navigation it holds does that instead.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Redirect {
  readonly _tag: "Redirect"
  readonly to: URL
  /** What the navigation there carries: who waits for it, the link that started it,
   * and how many redirects led to it. */
  readonly info: RouterInfo
  /** The navigation to `to`, made anew: told to whoever waits if a newer one took its
   * place meanwhile. Run apart from the decision that gave it, which it would stop. */
  readonly again: Effect.Effect<void>
}
/** What the router decided of a navigation: `Commit`, `Cancel` or `Redirect`. `Cancel`
 * is data; `Commit` carries the Effect that draws the screen, and `Redirect` the one
 * that navigates anew, which no schema describes, so the union stays a type.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type Decision = Commit | typeof Cancel.Type | Redirect

/** Whether a decision commits the navigation.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const isCommit = (decision: Decision): decision is Commit => decision._tag === "Commit"

/** What a decision that no navigation of the history holds goes on to, when it
 * redirects: the navigation to where it leads, made anew.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const redirectedAnew = (decision: Decision): Effect.Effect<void> =>
  Match.value(decision).pipe(
    Match.tag("Redirect", (redirect) => redirect.again),
    Match.orElse(() => Effect.void),
  )

/** What a decision the history will never commit is told: a Commit's `abandon`.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const abandoned = (decision: Decision): Effect.Effect<void> =>
  Match.value(decision).pipe(
    Match.tag("Commit", (commit) => commit.abandon),
    Match.tag("Cancel", () => Effect.void),
    Match.tag("Redirect", () => Effect.void),
    Match.exhaustive,
  )

/**
 * A navigation a blocker (`router.block`) is asked about before anything of it runs:
 *
 * - `Navigate`: to `url`, as `kind` says. `document` is true when it would load
 *   another document (an address the router does not answer for).
 * - `Unload`: the browser leaves the document by itself (the tab closes, an address is
 *   typed, the page reloads from the browser's own button). It does not say where, and
 *   only the browser's own prompt can stop it.
 *
 * @since 0.2.0
 * @category Navigation
 */
export const NavigationAttempt = /*#__PURE__*/ Schema.Union([
  /*#__PURE__*/ Schema.TaggedStruct("Navigate", {
    url: /*#__PURE__*/ Schema.instanceOf(URL),
    kind: NavigationKind,
    document: Schema.Boolean,
  }),
  /*#__PURE__*/ Schema.TaggedStruct("Unload", {}),
]).pipe(/*#__PURE__*/ Schema.toTaggedUnion("_tag"))
/**
 * A navigation a blocker is asked about: `Navigate` or `Unload`.
 *
 * @since 0.2.0
 * @category Navigation
 */
export type NavigationAttempt = typeof NavigationAttempt.Type

/**
 * Says whether to refuse a navigation, synchronously: the browser asks before the
 * navigation starts. A blocker that throws refuses it.
 *
 * @since 0.2.0
 * @category Navigation
 */
export type Blocker = (attempt: NavigationAttempt) => boolean

/** The navigation did not go on: its data failed at its origin, a newer one replaced
 * it, or the history refused it.
 *
 * @since 0.1.0
 * @category Navigation
 */
export class NavigationCancelled
  extends /*#__PURE__*/ Schema.TaggedError<NavigationCancelled>()("NavigationCancelled", {}) {}

/** What the router gives the history it listens to (`listen`): which addresses it
 * answers for, how it decides a navigation, and how it runs a form's action. A history
 * runs each Effect where it hears of the navigation: in the browser, inside its
 * `navigate` event, synchronously, as a navigation is cancelled there or not at all.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface NavigationHandler {
  /** Whether the router answers for this address. Others are left to the history. A
   * pure function of the address: the same answer whenever it is asked. */
  readonly claims: (url: URL) => boolean
  /** Runs before the URL moves (when `request.deferred`) and says whether to move it. */
  readonly decide: (request: NavigationRequest) => Effect.Effect<Decision>
  /** Told of a request that was replaced by another, or stopped, before it committed. */
  readonly dropped: (request: NavigationRequest) => Effect.Effect<void>
  /** A form posted to an address whose route has an action of the form's `intent`:
   * the router starts it, and says so (true). The navigation is then cancelled, and
   * the URL and the history stay as they are. It starts the action and does not wait
   * for it: a history runs it synchronously. */
  readonly acts: (url: URL, formData: FormData, key: Option.Option<string>, source: unknown) => Effect.Effect<boolean>
}

/** How `navigate` moves the history: where the entry goes (`history`, `auto` in place
 * of the current one when it is at the same address, after it otherwise), what the
 * router's info and the entry's state are, and what is told if the history aborts the
 * navigation before anything of the router's has heard it (`onAbort`: another script's
 * veto, a blocker's refusal).
 *
 * @since 0.2.0
 * @category Navigation
 */
export interface NavigateOptions {
  readonly history: "push" | "replace" | "auto"
  readonly info: RouterInfo
  /** The new entry's state: none leaves it without one. */
  readonly state: Option.Option<unknown>
  readonly onAbort: Effect.Effect<void>
  /** What started it, as `NavigationRequest.source` has it: the link that was pressed, for
   * code that hears it itself over a history in memory. The router marks it with
   * `data-navigation`, through redirects too. The browser's history leaves it out: it tells
   * the element of its own links and forms. */
  readonly source?: unknown
}

/** `navigate`'s options with nothing but where the entry goes and the router's info:
 * no state, no source, and nothing told of an abort. `more` gives any of them.
 *
 * @since 0.2.0
 * @category Navigation
 */
export const navigateOptions = (
  history: NavigateOptions["history"],
  info: RouterInfo,
  more: Partial<Pick<NavigateOptions, "state" | "onAbort" | "source">> = {},
): NavigateOptions => ({ history, info, state: Option.none(), onAbort: Effect.void, ...more })

/** What a navigation started with `navigate` comes to: done once its entry is the
 * current one, failed if it never is.
 *
 * @since 0.1.0
 * @category Navigation
 */
export interface Started {
  readonly committed: Effect.Effect<void, NavigationCancelled>
}

/**
 * The history, as an Effect service: the tag declares what it does, and
 * `NavigationShape` is derived from it.
 *
 * @since 0.1.0
 * @category Navigation
 */
export class Navigation
  extends /*#__PURE__*/ Context.Service<
    Navigation,
    {
      /** The address of the current entry. */
      readonly currentUrl: Effect.Effect<URL>
      /** Identity of the current entry, including replacement at the same address. */
      readonly currentEntryId: Effect.Effect<EntryId>
      /** The state written to the current entry. */
      readonly currentState: Effect.Effect<unknown>
      /** The address of the entry `delta` steps from the current one (`-1`: where Back
       * goes), when the history has one there that is this document's. */
      readonly urlAt: (delta: number) => Effect.Effect<Option.Option<URL>>
      /** How the document itself was reached: a reload, a traversal, a push. */
      readonly activation: Effect.Effect<NavigationKind>
      /** Writes the current entry's state. False when the entry could not keep it (a value
       * that cannot be cloned, a browser's limit). */
      readonly setState: (state: unknown) => Effect.Effect<boolean>
      /** Hands every navigation of the history to `handler` for as long as the scope lasts. */
      readonly listen: (handler: NavigationHandler) => Effect.Effect<void, never, Scope.Scope>
      /** Starts a navigation to `url`, resolved against the current entry's address. */
      readonly navigate: (url: string, options: NavigateOptions) => Effect.Effect<Started>
      /** Moves `delta` entries back (negative) or forward, if the history has one there. */
      readonly traverse: (delta: number) => Effect.Effect<void>
      /** Loads the current entry again. */
      readonly reload: (info: RouterInfo) => Effect.Effect<void>
      /** Refuses the navigations `blocker` says to, for as long as the scope lasts: before
       * anything of them runs, and the URL stays where it is. Where the history cannot
       * refuse one (a Back the browser does not let a page cancel), it goes on. */
      readonly block: (blocker: Blocker) => Effect.Effect<void, never, Scope.Scope>
      /** Whether a blocker of the history refuses this navigation now. */
      readonly blocks: (attempt: NavigationAttempt) => Effect.Effect<boolean>
    }
  >()("adeptus/Navigation") {}

/** What the history does: the service's own shape, derived from its tag.
 *
 * @since 0.1.0
 * @category Navigation
 */
export type NavigationShape = Navigation["Service"]

/** Whether a move from `from` to `to` changes only the fragment: the same origin,
 * path and query, and another hash.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const changesFragment = (from: URL, to: URL): boolean =>
  from.origin === to.origin && from.pathname === to.pathname && from.search === to.search && from.hash !== to.hash
