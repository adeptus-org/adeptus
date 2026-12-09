import { Boolean as Bool, Effect, Option, type Scope } from "effect"
import { Navigation } from "../../../navigation/Navigation"
import type { ScreenId } from "../../Ids"
import type { CacheRead } from "../../store/Store"
import { dataKeyOf } from "../reads/Addresses"
import { keepShown, reportBackground } from "../Background"
import type { Retained } from "../history/EntryRetention"
import type { Owner } from "../session/Owners"
import * as RefreshReads from "./RefreshReads"
import { pageOf } from "../screen/Parts"
import { layoutsOf } from "../screen/State"
import type { Found, LoadErrorData, Part, State } from "../screen/State"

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
  readonly refreshResources: (includes: (key: string) => boolean, force: boolean, read: RefreshReads.RefreshRead) => Effect.Effect<void>
  readonly duringRefresh: (parts: ReadonlySet<object>, read: RefreshReads.RefreshRead, force: boolean, includes: (key: string) => boolean) => Effect.Effect<void, never, Scope.Scope>
  /** A load reached the key: the changes shown over it are over. */
  readonly arrived: (key: string) => Effect.Effect<void>
}) {
  const newRefresh = yield* RefreshReads.make
  const backend = yield* Navigation
  const { now, liveOwner, read, persistData, acceptRead, refreshResources } = deps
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
    yield* deps.duringRefresh(new Set(included.map((part) => part.params)), once, forced, includes)
    yield* Effect.forEach(
      byKey.entries(),
      ([key, at]) =>
        once.read(key, read(at, url, Option.none(), forced)).pipe(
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
    if (now().screen.screenId === screen.screenId) yield* refreshResources((key) => includes(key) && once.current(key), forced, once)
  })
  /** The same in a fiber of its own, which nobody waits for: its failure is logged. */
  const refreshBehind = (keys?: ReadonlySet<string>, force?: boolean, except?: ReadonlySet<string>) => refreshScreen(keys, force, except).pipe(Effect.scoped, Effect.catchCause(reportBackground("The screen could not be loaded again")))
  return { refreshBehind }
})
