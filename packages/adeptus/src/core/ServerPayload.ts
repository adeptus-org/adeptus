import { Schema } from "effect"
import { DataKey, RouteId } from "./Ids"
import { FieldIssue, FormFields } from "./route/Actions"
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
  key: DataKey,
  query: Schema.String,
  /** How much longer it is fresh, and may be drawn at all, from when the server sent
   * it: the response's own timing (an HTTP `max-age`, say), not the query's default. */
  lifetime: Lifetime,
  /** A positive freshness window ran out during rendering. Without this
   * marker a zero lifetime with unbounded reuse also describes no-cache. */
  becameStale: Schema.optionalKey(Schema.Literal(true)),
  /** Dependencies for client invalidation. Query arguments already disclosed
   * by this document use exact keys. Hidden arguments use the query tag. */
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


/** Exact keys that already occur in this document, and only query names for
 * other inputs. Both kinds of first-screen answer can observe invalidations. */
const Observes = Schema.optionalKey(Schema.Struct({
  keys: Schema.optionalKey(Schema.Array(Schema.String)),
  queries: Schema.optionalKey(Schema.Array(Schema.String)),
}))
const datum = { key: DataKey, query: Schema.String, value: Schema.Unknown, observes: Observes }

/** Initial data with an explicit lifetime follows the receiving cache's policy.
 * A no-store answer is drawn once, without writing to history or the store. */
export const InitialDatum = Schema.Union([
  Schema.Struct({
    ...datum,
    storable: Schema.Literal(true),
    lifetime: Lifetime,
    becameStale: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({
    ...datum,
    storable: Schema.optionalKey(Schema.Never),
    lifetime: Schema.optionalKey(Schema.Never),
    becameStale: Schema.optionalKey(Schema.Never),
  }),
])
export type InitialDatum = typeof InitialDatum.Type

/**
 * A native form the action did not save, as the page drawn in answer to it shows it:
 * the route and intent it was posted to, what became of it, and of what was sent only
 * the fields its binding lets be echoed (`fields`), never any other. The client takes
 * it as that action's latest run, so its page goes on showing it once hydrated.
 */
export const ShippedAction = Schema.Struct({
  routeId: RouteId,
  intent: Schema.String,
  input: FormFields,
  outcome: Schema.Union([
    /** The fields the input schema refused. */
    Schema.TaggedStruct("Invalid", { issues: Schema.Array(FieldIssue) }),
    /** The action's declared error, encoded with its contract's JSON codec. */
    Schema.TaggedStruct("Refused", { error: Schema.Unknown }),
  ]),
})
export type ShippedAction = typeof ShippedAction.Type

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
  pending: Schema.Array(Schema.Struct({ key: DataKey, query: Schema.String })),
  /** The `no-store` answers the drawn screen was rendered with (`InitialDatum`): for
   * the first decision of this document only, taken by one router at most. A payload
   * without them is still one. */
  initialData: Schema.optionalKey(Schema.Array(InitialDatum)),
  /** Typed public configuration entries encoded on the server (`PublicConfig`) and
   * decoded on the client with the same `Schema`. */
  config: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  /** The native form this page was drawn in answer to, when the action did not save it. */
  action: Schema.optionalKey(ShippedAction),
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
      Schema.TaggedStruct("Once", { value: Schema.Unknown, observes: Observes }),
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
