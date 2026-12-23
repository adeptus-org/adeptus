import { Array as Arr, Boolean as Bool, Context, Effect, FiberSet, Layer, Option } from "effect"
import {
  BrowserNavigation,
  hasNativePrecommit,
  historyOf,
  NavigationUnsupported,
  NoCurrentEntry,
  windowHere,
} from "./BrowserMode"
import type { CommitMode } from "./BrowserMode"
import { makeClaims, quiet, wrapInfo } from "./Envelope"
import { listeningIn } from "./Handlers"
import { listen } from "./Listener"
import { EntryId, Navigation, NavigationAttempt, NavigationCancelled } from "../../core/Navigation"
import type { Blocker } from "../../core/Navigation"
import * as Blockers from "../Blockers"
import * as Departures from "./Departures"
import { detached } from "../../core/effect/services"

/**
 * The history of the browser, its Navigation API, as the `Navigation` service. How a
 * navigation is held before the URL moves is its commit mode (`./BrowserMode`); what it
 * hears of the browser is its listener (`./Listener`).
 */

export { BrowserNavigation, CommitMode, hasNativePrecommit, NavigationUnsupported } from "./BrowserMode"
export { DrawingNavigation } from "../DrawingNavigation"
export type { Drawing } from "../DrawingNavigation"
export { handlerOf } from "./Handlers"

const makeBrowser = /*#__PURE__*/ Effect.fnUntraced(function* (
  preferred: CommitMode | undefined,
  of: Option.Option<Window>,
) {
  // The window whose history it is: the one given, else the page's own.
  const window = yield* Effect.fromOption(Option.orElse(of, windowHere), () => new NavigationUnsupported())
  const navigation = yield* Effect.fromOption(historyOf(window), () => new NavigationUnsupported())
  // Native where the browser has it, unless the emulation is asked for.
  const mode: CommitMode = Bool.match(hasNativePrecommit(window) && preferred !== "emulated", {
    onTrue: () => "native",
    onFalse: () => "emulated",
  })
  const claims = makeClaims()
  // What a promise of the browser's tells (another listener's veto) runs in the history's
  // own scope, and ends with it.
  const tell = yield* detached(FiberSet.makeRuntime<never>())
  const blockers = yield* Blockers.make
  /** While a blocker is held, the page asks the browser to confirm before it leaves the
   * document (`beforeunload`): only then, as the listener keeps a page out of the
   * back/forward cache in some browsers. */
  const departures = yield* Departures.make
  const unloading = (blocker: Blocker) =>
    listeningIn(window, "beforeunload", (event) => {
      // A navigation the page started is asked about by its navigate event, where it goes.
      if (departures.taken(event)) return
      if (Blockers.refuses(blocker, NavigationAttempt.cases.Unload.make({}))) event.preventDefault()
    })

  // updateCurrentEntry throws a DataCloneError for a value it cannot keep: an Option.
  const writeState = Option.liftThrowable((state: unknown) => navigation.updateCurrentEntry({ state }))

  // The entry the document is at, and its address. The Navigation API leaves them
  // null only for a document that is not fully active (or on another origin's
  // entry), where no router runs: reading one there is a defect, said by name.
  const present = <A>(value: A | null | undefined, missing: NoCurrentEntry["missing"]): A =>
    Option.getOrThrowWith(Option.fromNullishOr(value), () => new NoCurrentEntry({ missing }))
  const current = () => present(navigation.currentEntry, "entry")

  const backend = Navigation.of({
    currentUrl: Effect.sync(() => new URL(present(current().url, "URL"))),
    currentEntryId: Effect.sync(() => EntryId.make(current().id)),
    currentState: Effect.sync(() => current().getState()),
    urlAt: (delta) =>
      Effect.sync(() =>
        Arr.get(navigation.entries(), current().index + delta).pipe(
          Option.filter((entry) => entry.sameDocument),
          Option.flatMapNullishOr((entry) => entry.url),
          Option.map((url) => new URL(url)),
        ),
      ),
    activation: Effect.sync(() => navigation.activation?.navigationType ?? "push"),
    // A value that cannot be cloned, or over the browser's limit, is not written: the
    // entry keeps what it had, and the screen is built again from the URL next time.
    setState: (state) => Effect.sync(() => Option.isSome(writeState(state))),
    listen: listen({ navigation, window, mode, claims, blocks: blockers.blocks, departures }),
    navigate: (url, { history, info, state, onAbort }) =>
      Effect.sync(() => {
        const envelope = wrapInfo(info)
        departures.start()
        // No state is none: the browser reads an `undefined` option as absent.
        const result = navigation.navigate(url, { history, info: envelope, state: Option.getOrUndefined(state) })
        result.committed?.catch(claims.unlessClaimed(envelope, () => void tell(onAbort)))
        quiet(result)
        return {
          committed: Option.match(Option.fromNullishOr(result.committed), {
            onNone: () => Effect.void,
            onSome: (committed) =>
              Effect.asVoid(Effect.tryPromise({ try: () => committed, catch: () => new NavigationCancelled() })),
          }),
        }
      }),
    traverse: (delta) =>
      Effect.sync(() => {
        const target = Arr.get(navigation.entries(), current().index + delta)
        if (Option.isSome(target)) quiet(navigation.traverseTo(target.value.key))
      }),
    reload: (info) =>
      Effect.sync(() => {
        departures.start()
        quiet(navigation.reload({ info: wrapInfo(info) }))
      }),
    block: (blocker) => blockers.register(blocker, unloading(blocker)),
    blocks: (attempt) => Effect.sync(() => blockers.blocks(attempt)),
  })
  return Context.make(Navigation, backend).pipe(Context.add(BrowserNavigation, BrowserNavigation.of({ mode })))
})

/** The browser's Navigation API, with the native deferred commit where the
 * browser has it and the emulation elsewhere. `prefer` forces one of the two. It
 * provides the history, and how it commits (`BrowserNavigation`). The history is the
 * window's given (an iframe's, a popup's), and the page's own by default.
 *
 * @since 0.1.0
 * @category Navigation
 */
export const layerBrowser = (
  prefer?: CommitMode,
  window?: Window,
): Layer.Layer<Navigation | BrowserNavigation, NavigationUnsupported> =>
  Layer.effectContext(makeBrowser(prefer, Option.fromNullishOr(window)))
