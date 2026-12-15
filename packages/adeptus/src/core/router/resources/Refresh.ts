import { Array as Arr, Context, Data, Effect, Option } from "effect"
import type { Batch } from "../../journal/Operations"
import { Navigation } from "../../Navigation"
import { keepShown, reportBackground } from "../Background"
import * as RefreshReads from "./RefreshReads"
import { pageOf } from "../screen/Parts"
import { matchOf } from "../screen/Matches"
import { layoutsOf } from "../screen/State"
import type { Part } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"
import { KeyReads } from "../reads/Loads"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { ScreenResources } from "./Resources"
import { ResourceRevalidation } from "./ResourceRevalidation"
import { RefreshesUnderway } from "./Refreshes"
import { PendingChanges } from "../actions/PendingChanges"
import * as Wiring from "../../effect/Wiring"

/** A save without named invalidations reloads the whole screen, except for the
 * keys already being refreshed. Expiration events target only the keys named. */
type Refresh = Data.TaggedEnum<{
  AllExcept: { readonly except: ReadonlySet<string> }
  Keys: { readonly keys: ReadonlySet<string>; readonly force: boolean; readonly batch: Batch }
}>
export const Refresh = /*#__PURE__*/ Data.taggedEnum<Refresh>()

/** What is on screen, loaded again behind what it shows. */
export interface Refreshes {
  /** Loads again what the request names, in a fiber of its own that nobody waits
   * for: its failure is logged. */
  readonly refreshBehind: (request: Refresh) => Effect.Effect<void>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const { now } = yield* ScreenState
  const { liveOwner } = yield* Owners
  const { read } = yield* KeyReads
  const { persistData } = yield* EntryHistory
  const { refreshResources } = yield* ScreenResources
  const { reserveRead } = yield* ResourceRevalidation
  const { during } = yield* RefreshesUnderway
  const { arrived } = yield* PendingChanges
  const newRefresh = yield* RefreshReads.make
  const backend = yield* Navigation
  const refreshScreen = Effect.fn("Router.refreshScreen")(function* (request: Refresh) {
    const { includes, forced, batch } = Refresh.$match(request, {
      AllExcept: ({ except }) => ({ includes: (key: string) => !except.has(key), forced: true, batch: [] }),
      Keys: ({ keys, force, batch }) => ({ includes: (key: string) => keys.has(key), forced: force, batch }),
    })
    const once = yield* newRefresh(batch)
    const screen = now().screen
    const url = new URL(screen.href, yield* backend.currentUrl)
    const parts: ReadonlyArray<Part> = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))]
    // Each key once, whichever of them read it.
    const included = parts.filter((part) => includes(part.key))
    const byKey = Arr.groupBy(
      included.flatMap((part) =>
        Option.toArray(liveOwner(part)).map(({ found }) => ({
          key: part.key,
          found,
          page: Option.map(
            Option.liftPredicate(part, (level) => "screenId" in level),
            (level) => level.screenId,
          ),
        })),
      ),
      (target) => target.key,
    )
    yield* during({ parts: new Set(included.map(matchOf)), read: once, force: forced }, includes)
    yield* Effect.forEach(
      Object.values(byKey),
      (targets) => {
        const { key, found } = Arr.lastNonEmpty(targets)
        return once.read(key, read(found, url, Option.none(), forced)).pipe(
          // Drawn as it arrives, in the order the reads arrive: an encoder that takes its
          // time never holds an answer back behind a later one. The entry's snapshot
          // follows, so a reload draws what the server said; a copy nobody may keep
          // (`no-store`) goes before the answer is drawn.
          Effect.tap((answer) =>
            Effect.flatMap(reserveRead(key, targets, url, answer), (draw) =>
              Effect.andThen(
                arrived(key),
                drawnThenRetained(answer, draw, persistData(found, url, screen.screenId, key, answer)),
              ),
            ),
          ),
          keepShown,
          once.during(key),
        )
      },
      { concurrency: "unbounded", discard: true },
    )
    yield* Effect.when(
      refreshResources((key) => includes(key) && once.current(key), forced, once),
      Effect.sync(() => now().screen.screenId === screen.screenId),
    )
  })
  /** The same in a fiber of its own, which nobody waits for: its failure is logged. */
  const refreshBehind = (request: Refresh) =>
    refreshScreen(request).pipe(
      Effect.scoped,
      Effect.catchCause(reportBackground("The screen could not be loaded again")),
    )
  return Refreshing.of({ refreshBehind })
})

/** Loading again what is on screen, behind it: after a change, a save or a session. */
export class Refreshing extends /*#__PURE__*/ Context.Service<Refreshing, Refreshes>()("adeptus/router/Refreshing") {}

export const piece = /*#__PURE__*/ Wiring.piece(Refreshing, make())
