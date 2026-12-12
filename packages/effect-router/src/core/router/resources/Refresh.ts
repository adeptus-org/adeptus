import { Context, Effect, Layer, Option } from "effect"
import type { Batch } from "../../journal/Operations"
import { Navigation } from "../../Navigation"
import { dataKeyOf } from "../reads/Addresses"
import { keepShown, reportBackground } from "../Background"
import * as RefreshReads from "./RefreshReads"
import { pageOf } from "../screen/Parts"
import { layoutsOf } from "../screen/State"
import type { Part } from "../screen/State"
import { ScreenState } from "../screen/Screens"
import { Owners } from "../session/Owners"
import { KeyReads } from "../reads/Loads"
import { drawnThenRetained, EntryHistory } from "../history/EntryRetention"
import { ScreenResources } from "./Resources"
import { PendingChanges } from "../actions/PendingChanges"

interface RefreshOptions {
  readonly keys?: ReadonlySet<string>
  readonly force: boolean
  readonly except?: ReadonlySet<string>
  readonly batch?: Batch | undefined
}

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
  const refreshScreen = Effect.fn("Router.refreshScreen")(function*({ keys, force, except, batch }: RefreshOptions) {
    const forced = keys === undefined || force
    const once = newRefresh(batch)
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
          once.during(key),
        ),
      { concurrency: "unbounded", discard: true },
    )
    yield* Effect.when(refreshResources((key) => includes(key) && once.current(key), forced, once),
      Effect.sync(() => now().screen.screenId === screen.screenId))
  })
  /** The same in a fiber of its own, which nobody waits for: its failure is logged. */
  const refreshBehind = (options: RefreshOptions) => refreshScreen(options).pipe(
    Effect.scoped,
    Effect.catchCause(reportBackground("The screen could not be loaded again")),
  )
  return { refreshBehind }
})

/** Loading again what is on screen, behind it: after a change, a save or a session. */
export class Refreshing extends Context.Service<Refreshing, Effect.Success<ReturnType<typeof make>>>()("effect-router/router/Refreshing") {}

export const layer = Layer.effect(Refreshing, make())
