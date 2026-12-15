import { Clock, Context, Effect, Option } from "effect"
import * as RouterTiming from "../../inspector/RouterTiming"
import type { VersionedRead } from "../../cache/CacheLookup"
import { readsOnServer } from "../../query/RouteQuery"
import { remainingAt } from "../../store/Store"
import type { Lifetime } from "../../store/Store"
import type { Arrival } from "../firstscreen/Arrival"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { KeyReads } from "../reads/Loads"
import { ScreenState } from "../screen/Screens"
import type { LoadErrorData } from "../screen/State"
import type { RefreshRead } from "./RefreshReads"
import type { ResourceRead } from "./ResourceReads"
import * as Wiring from "../../effect/Wiring"

// Where a resource's answer comes from besides the store: the render's reservation of
// it, the render's own answer, or a load, timed for the inspector when one watches.

/** What memory would hold of a resource: drawn at once, loaded again once stale. */
export interface HeldAnswer {
  readonly data: unknown
  readonly stale: boolean
  readonly lifetime: Lifetime
}

/** Where a resource's answer comes from besides the store. */
export interface Sources {
  /** Reads a resource's key, timed for the inspector when one watches: `early` for a
   * load started before its navigation commits. */
  readonly readResource: (
    name: string,
    read: ResourceRead,
    force: boolean,
    early: boolean,
  ) => Effect.Effect<VersionedRead, LoadErrorData>
  /** The document's first reads that a server's render still sends this resource's
   * key to: its reservation holds the read. */
  readonly reserved: (read: ResourceRead, initialReads: Option.Option<RefreshRead>) => Option.Option<RefreshRead>
  /** What the render answered a resource with, held as memory would hold it fresh:
   * drawn at once, and not loaded again. Only an entry its response let be kept. */
  readonly onceHeld: (read: ResourceRead) => Option.Option<HeldAnswer>
  /** Tells the inspector a resource was drawn from what was held. */
  readonly heldFrom: (name: string, read: ResourceRead, source: "history" | "ssr" | "cache", stale: boolean) => void
  /** Times the wait for a reserved answer, when the inspector watches. */
  readonly streamed: (name: string, read: ResourceRead, wait: Effect.Effect<Arrival>) => Effect.Effect<Arrival>
}

export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const clock = yield* Clock.Clock
  const { now } = yield* ScreenState
  const { readKey } = yield* KeyReads
  const {
    isReserved,
    first: { onceOf },
  } = yield* ShippedAnswers
  // The inspector's own measurements, when one watches.
  const observer = Option.map(Option.fromUndefinedOr((yield* RouterTiming.make).resources), (timing) =>
    timing(now, readKey),
  )
  return ResourceSources.of({
    readResource: (name, read, force, early) =>
      Option.match(observer, {
        onNone: () => readKey(read, force),
        onSome: (timing) => timing.read(name, read, force, early),
      }),
    reserved: (read, initialReads) =>
      Option.filter(
        initialReads,
        () => readsOnServer(read.asked) && isReserved(read.key, read.asked.source.definition.name),
      ),
    onceHeld: (read) =>
      Option.map(
        Option.filter(onceOf(read.key, read.asked), (once) => once.storable),
        (once) => {
          const lifetime = remainingAt(once.lifetime, once.at, clock.currentTimeMillisUnsafe())
          return { data: once.value, stale: lifetime.freshFor === 0, lifetime }
        },
      ),
    heldFrom: (name, read, source, stale) => {
      if (Option.isSome(observer)) observer.value.held(name, read, source, stale)
    },
    streamed: (name, read, wait) =>
      Option.match(observer, {
        onNone: () => wait,
        onSome: (timing) => timing.stream(name, read, wait),
      }),
  })
})

/** Where a resource's answer comes from besides the store. */
export class ResourceSources
  extends /*#__PURE__*/ Context.Service<ResourceSources, Sources>()("adeptus/router/ResourceSources") {}

export const piece = /*#__PURE__*/ Wiring.piece(ResourceSources, make())
