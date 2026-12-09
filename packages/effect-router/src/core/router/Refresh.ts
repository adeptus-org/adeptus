import { Boolean as Bool, Effect, Option } from "effect"
import { Navigation } from "../../navigation/Navigation"
import type { ScreenId } from "../Ids"
import type { CacheRead } from "../Store"
import { dataKeyOf } from "./Addresses"
import { keepShown, reportBackground } from "./Background"
import type { Retained } from "./EntryRetention"
import type { Owner } from "./Owners"
import { pageOf } from "./Parts"
import { layoutsOf } from "./State"
import type { Found, LoadErrorData, Part, State } from "./State"

/** An answer drawn, and written to the history entry after it: but a copy nobody may
 * keep (`no-store`) is taken away from the entry before its answer is drawn. */
export const drawnThenRetained = (answer: Pick<CacheRead, "storable">, draw: Effect.Effect<void>, retain: Effect.Effect<void>) =>
  Bool.match(answer.storable, {
    onTrue: () => Effect.andThen(draw, retain),
    onFalse: () => Effect.andThen(retain, draw),
  })

/** What is on screen, loaded again behind what it shows. */
export const make = Effect.fnUntraced(function*(deps: {
  readonly now: () => State
  readonly liveOwner: (part: { readonly params: object }) => Option.Option<Owner>
  readonly read: (found: Found, url: URL, formData: Option.Option<FormData>, force: boolean) => Effect.Effect<CacheRead, LoadErrorData>
  readonly persistData: (found: Found, url: URL, screenId: ScreenId, key: string, answer: Retained) => Effect.Effect<void>
  readonly acceptRead: (found: Found, url: URL, page: Option.Option<ScreenId>, answer: CacheRead) => Effect.Effect<void>
  readonly refreshResources: (keys?: ReadonlySet<string>, since?: number, force?: boolean) => Effect.Effect<void>
  /** The turn a refresh begins at: resource loads that begin later answer for it. */
  readonly turn: () => number
  /** A load reached the key: the changes shown over it are over. */
  readonly arrived: (key: string) => Effect.Effect<void>
}) {
  const backend = yield* Navigation
  const { now, liveOwner, read, persistData, acceptRead, refreshResources } = deps
  /** Loads again what is on screen, behind what it shows: after a change, so the
   * page and its layouts show what the server now has, even where nothing named it.
   * Given `keys`, only theirs; `force`, past what HTTP caches hold (what was made old
   * on purpose): the whole screen is always loaded so. */
  const refreshScreen = Effect.fn("Router.refreshScreen")(function*(keys?: ReadonlySet<string>, force = false) {
    const forced = keys === undefined || force
    const since = deps.turn()
    const screen = now().screen
    const url = new URL(screen.href, backend.currentUrl())
    const parts: ReadonlyArray<Part> = [...layoutsOf(screen), ...Option.toArray(pageOf(screen))]
    // Each key once, whichever of them read it.
    const included = parts.filter((part) => !keys || keys.has(part.key))
    const byKey = new Map(included.flatMap((part) => Option.toArray(liveOwner(part)).map((owner) => [part.key, owner.found] as const)))
    yield* Effect.forEach(
      byKey.values(),
      (at) =>
        read(at, url, Option.none(), forced).pipe(
          Effect.tap(() => deps.arrived(dataKeyOf(at, url))),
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
    yield* refreshResources(keys, since, forced)
  })
  /** The same in a fiber of its own, which nobody waits for: its failure is logged. */
  const refreshBehind = (keys?: ReadonlySet<string>, force?: boolean) => refreshScreen(keys, force).pipe(Effect.catchCause(reportBackground("The screen could not be loaded again")))
  return { refreshBehind }
})
