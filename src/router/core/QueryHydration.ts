import { Effect, Schema } from "effect"
import { Query } from "effect/ui"
import { unsafeCoerce } from "./coerce"

/**
 * The query cache's entries, carried from a server's render to the page it renders:
 * what `effect/ui` itself ships as `~query` (by query name, `[argsKey, 0, value,
 * timestamp]` for a Success, `[argsKey, 1, errors, timestamp]` for a Failure, each
 * value with its query's JSON codec). It is decoded by the queries themselves as they
 * are read: here it is only an object.
 */
export const Dehydrated = Schema.Record(Schema.String, Schema.Array(Schema.Array(Schema.Unknown)))
export type Dehydrated = typeof Dehydrated.Type

/**
 * What the router needs of a query cache that `effect/ui` exports only to its own
 * runtime (`Query.internals`, marked internal and left out of its types): taking its
 * settled entries out on the server, and putting them in on the client. The public
 * API has no other way to move a cache from one to the other outside a component
 * tree (`HtmlServer.renderToHtml`, `HtmlHydrate.hydrate`). This is the one place
 * the router reaches for it, so that a change there is a change here alone.
 *
 * Provisional: see NOTES.md (Query de effect/ui). A change to `internals` or to
 * `~query` breaks this with no type error; test/server-router.test.ts and the SSR e2e
 * catch it.
 */
interface CacheInternals {
  /** Every settled entry, as `~query`. Interrupts the fetches still in flight. */
  readonly dehydrate: () => Dehydrated
  /** Holds the entries until their query is read, decoded then. Opens the window in
   * which a hydrated entry is served as it is, without fetching. */
  readonly hydrate: (raw: unknown) => void
  /** Closes that window: from then on each entry ages as any other, from the hydration. */
  readonly closeWindow: () => void
}

const internals = (cache: Query.Cache["Service"]): CacheInternals =>
  unsafeCoerce<{ readonly internals: (cache: unknown) => CacheInternals }>(Query).internals(cache)

/** The cache's settled entries, to ship with a server's render. */
export const dehydrate: Effect.Effect<Dehydrated, never, Query.Cache> = Effect.map(
  Query.Cache,
  (cache) => internals(cache).dehydrate(),
)

/** Puts a server's entries in the cache as answers of the network: they win over
 * anything a history entry kept, and the first screen reads them without fetching. */
export const hydrate = (entries: Dehydrated): Effect.Effect<void, never, Query.Cache> =>
  Effect.map(Query.Cache, (cache) => internals(cache).hydrate(entries))

/** Once the first screen is drawn: the hydrated entries age, and refetch, as any other. */
export const closeWindow: Effect.Effect<void, never, Query.Cache> = Effect.map(
  Query.Cache,
  (cache) => internals(cache).closeWindow(),
)
