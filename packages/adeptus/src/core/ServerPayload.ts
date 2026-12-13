import { Schema } from "effect"
import { RouteId } from "./Ids"
import { OmissionReason, RouterEvent } from "./journal/Event"
import { Lifetime } from "./store/Store"

/**
 * One entry of a query, shipped from a server's render to the page it renders: the
 * store's key (the query's name and its canonical arguments), and its result, encoded
 * with the query's own JSON codecs (`success`, or `error`). The client decodes it with
 * the same query and puts it in its store as an answer of the network.
 *
 * Shaped for entries that arrive one by one later (streaming): each names its query
 * and its key, says whether it succeeded, and carries the render it belongs to
 * (`ServerPayload.render`), so one from another render is never adopted.
 */
export const ShippedEntry = Schema.Struct({
  key: Schema.String,
  query: Schema.String,
  /** How much longer it is fresh, and may be drawn at all, from when the server sent
   * it: the response's own timing (an HTTP `max-age`, say), not the query's default. */
  lifetime: Lifetime,
  /** A positive freshness window ran out during rendering. Without this
   * marker a zero lifetime with unbounded reuse also describes no-cache. */
  becameStale: Schema.optionalKey(Schema.Literal(true)),
  /** The entries it was built from (a query whose fetcher `get`s others), so the
   * client's store makes it old when one of them changes there. */
  builtFrom: Schema.optional(Schema.Array(Schema.String)),
  result: Schema.Union([
    Schema.TaggedStruct("Success", { value: Schema.Unknown }),
    Schema.TaggedStruct("Failure", { error: Schema.Unknown }),
    /** A first screen's load that died (a bug, not an error its query declares): said
     * with nothing of what happened, which stays in the server's log. The client draws
     * the error view and its retry, without loading it again by itself. */
    Schema.TaggedStruct("Defect", {}),
  ]),
})
export type ShippedEntry = typeof ShippedEntry.Type


/**
 * The answer a layout or page of the first screen read and nobody may keep (`no-store`),
 * shipped once for the screen the server drew with it: its key, its query, and its value
 * encoded with the query's `success` codec. It is not an entry of the store: the client
 * draws that first screen with it, and the next visit asks the network.
 *
 * Whatever `success` encodes reaches the browser, also fields no view draws: a route's
 * query returns what its user may see.
 */
export const InitialDatum = Schema.Struct({
  key: Schema.String,
  query: Schema.String,
  value: Schema.Unknown,
  /** Whether its response let anybody keep it (absent: `no-store`): what the page's
   * history entry may keep of it. */
  storable: Schema.optionalKey(Schema.Boolean),
  /** The time it had left as the render sent it, for one its response let be kept:
   * what the page's history entry keeps it for. */
  lifetime: Schema.optionalKey(Lifetime),
  /** As in ShippedEntry, when a storable answer aged before delivery. */
  becameStale: Schema.optionalKey(Schema.Literal(true)),
  /** One-screen invalidations. Exact keys already occur elsewhere in this document.
   * For other inputs only the query definition name crosses the wire. */
  observes: Schema.optionalKey(Schema.Struct({
    keys: Schema.optionalKey(Schema.Array(Schema.String)),
    queries: Schema.optionalKey(Schema.Array(Schema.String)),
  })),
})
export type InitialDatum = typeof InitialDatum.Type

/**
 * What a server's render hands the page it renders, in a `<script type="application/json">`:
 * the screen it drew, and the entries of the queries that screen reads (only those:
 * nothing else the server's store held). The client adopts them and draws the same
 * screen at once, without the network.
 */
export const ServerPayload = Schema.Struct({
  /** This render, told apart from any other: what a later entry would name. */
  render: Schema.String,
  /** The session it was rendered for (`SessionIdentity`): a client of another session
   * adopts none of its entries. */
  identity: Schema.String,
  /** The address rendered: the client hydrates only if it is still there. */
  href: Schema.String,
  status: Schema.Number,
  screen: Schema.Literals(["Loading", "Ready", "Failed", "Invalid", "NotFound"]),
  routeId: Schema.NullOr(RouteId),
  /** Whether the HTML has the screen drawn, or only the page around it (the client draws it). */
  rendered: Schema.Boolean,
  entries: Schema.Array(ShippedEntry),
  /** The entries the server is still loading for this screen (its resources that are
   * queries). Each late frame supplies an answer or signals an omission, so
   * the client can start its read without waiting for unrelated resources. */
  pending: Schema.Array(Schema.Struct({ key: Schema.String, query: Schema.String })),
  /** The `no-store` answers the drawn screen was rendered with (`InitialDatum`): for
   * the first decision of this document only, taken by one router at most. A payload
   * without them is still one. */
  initialData: Schema.optionalKey(Schema.Array(InitialDatum)),
  /** Typed public configuration entries encoded on the server (`PublicConfig`) and
   * decoded on the client with the same `Schema`. */
  config: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  /** Development-only server journal events carried into the client's devtools timeline. */
  journal: Schema.optionalKey(Schema.Array(RouterEvent)),
})
export type ServerPayload = typeof ServerPayload.Type

/**
 * An entry sent after the first screen, in the same response, once the server has it:
 * the render and the session it belongs to (one of another is never adopted), and the
 * entry itself, its result encoded with its query's JSON codecs (an error too).
 */
export const LateEntry = Schema.Struct({
  render: Schema.String,
  identity: Schema.String,
  /** Time spent reading on the server, independent of the client clock. */
  serverMillis: Schema.optionalKey(Schema.Number),
  entry: Schema.Struct({
    ...ShippedEntry.fields,
    // Neither variant can be a stored entry in the initial payload.
    result: Schema.Union([
      ShippedEntry.fields.result,
      Schema.TaggedStruct("Once", { value: Schema.Unknown, observes: InitialDatum.fields.observes }),
      Schema.TaggedStruct("Omitted", { reason: OmissionReason }),
    ]),
  }),
})
export type LateEntry = typeof LateEntry.Type

/** A late entry as the page took it: when it arrived, by the page's own clock, if the
 * page said. Its lifetime counts from then, not from when the router adopts it: the
 * page's clock alone, so a server's clock that is off by any amount changes nothing. */
export interface ReceivedLate extends LateEntry {
  readonly receivedAt?: number
}
