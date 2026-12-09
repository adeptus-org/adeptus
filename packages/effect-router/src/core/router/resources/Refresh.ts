import { Boolean as Bool, Context, Effect, Layer, Option } from "effect"
import { Navigation } from "../../../navigation/Navigation"
import type { CacheRead } from "../../store/Store"
import { dataKeyOf } from "../reads/Addresses"
import { keepShown, reportBackground } from "../Background"
import * as RefreshReads from "./RefreshReads"
import { pageOf } from "../screen/Parts"
import { layoutsOf } from "../screen/State"
import type { Part } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"
import { KeyReads } from "../reads/Loads"
import { EntryHistory } from "../history/EntryRetention"
import { ScreenResources } from "./Resources"
import { PendingChanges } from "../actions/PendingChanges"

/** An answer drawn, and written to the history entry after it: but a copy nobody may
 * keep (`no-store`) is taken away from the entry before its answer is drawn. */
export const drawnThenRetained = (answer: Pick<CacheRead, "storable">, draw: Effect.Effect<void>, retain: Effect.Effect<void>) =>
  Bool.match(answer.storable, {
    onTrue: () => Effect.andThen(draw, retain),
    onFalse: () => Effect.andThen(retain, draw),
  })

/** What is on screen, loaded again behind what it shows. */
export const make = Effect.fnUntraced(function*() {
  const { now } = yield* ScreenState
  const { liveOwner } = yield* Owners
  const { read } = yield* KeyReads
  const { persistData } = yield* EntryHistory
  const { acceptRead, refreshResources, duringRefresh } = yield* ScreenResources
  const { arrived } = yield* PendingChanges
  const newRefresh = yield* RefreshReads.make
  const backend = yield* Navigation
  /** Loads again what is on screen, behind what it shows: after a change, so the
   * page and its layouts show what the server now has, even where nothing named it.
   * Given `keys`, only theirs; `force`, past what HTTP caches hold (what was made old
   * on purpose): the whole screen is always loaded so. */
  const refreshScreen = Effect.fn("Router.refreshScreen")(function*(keys?: ReadonlySet<string>, force = false, except?: ReadonlySet<string>) {
    const forced = keys === undefined || force
    const once = newRefresh()
    const screen = now().screen
    const url = new URL(screen.href, backend.currentUrl())
    const parts: ReadonlyArray<Part> = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))]
    // Each key once, whichever of them read it.
    const includes = (key: string) => (!keys || keys.has(key)) && !except?.has(key)
    const included = parts.filter((part) => includes(part.key))
    const byKey = new Map(included.flatMap((part) => Option.toArray(liveOwner(part)).map((owner) => [part.key, owner.found] as const)))
    yield* duringRefresh(new Set(included.map((part) => part.params)), once, forced, includes)
    yield* Effect.forEach(
      byKey.entries(),
      ([key, at]) =>
        once.read(key, read(at, url, Option.none(), forced)).pipe(
          Effect.tap(() => arrived(dataKeyOf(at, url))),
          // Drawn as it arrives, in the order the reads arrive: an encoder that takes its
          // time never holds an answer back behind a later one. The entry's snapshot
          // follows, so a reload draws what the server said; a copy nobody may keep
          // (`no-store`) goes before the answer is drawn.
          Effect.tap((answer) => drawnThenRetained(answer,
            Effect.forEach(parts.filter((part) => part.key === dataKeyOf(at, url)), (part) =>
              Effect.forEach(Option.toArray(liveOwner(part)), (owner) => acceptRead(owner.found, url,
                "screenId" in part ? Option.some(part.screenId) : Option.none(), answer), { discard: true }), { discard: true }),
            persistData(at, url, screen.screenId, dataKeyOf(at, url), answer))),
          keepShown,
        ),
      { concurrency: "unbounded", discard: true },
    )
    if (now().screen.screenId === screen.screenId) yield* refreshResources((key) => includes(key) && once.current(key), forced, once)
  })
  /** The same in a fiber of its own, which nobody waits for: its failure is logged. */
  const refreshBehind = (keys?: ReadonlySet<string>, force?: boolean, except?: ReadonlySet<string>) => refreshScreen(keys, force, except).pipe(Effect.scoped, Effect.catchCause(reportBackground("The screen could not be loaded again")))
  return { refreshBehind }
})

/** Loading again what is on screen, behind it: after a change, a save or a session. */
export class Refreshing extends Context.Service<Refreshing, { readonly refreshBehind: (keys?: ReadonlySet<string>, force?: boolean, expired?: ReadonlySet<string>) => Effect.Effect<void> }>()("effect-router/router/Refreshing") {}

export const layer = Layer.effect(Refreshing, make())
