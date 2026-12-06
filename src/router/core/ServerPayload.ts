import { Schema } from "effect"
import { Lifetime } from "./Store"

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
  result: Schema.Union([
    Schema.TaggedStruct("Success", { value: Schema.Unknown }),
    Schema.TaggedStruct("Failure", { error: Schema.Unknown }),
  ]),
})
export type ShippedEntry = typeof ShippedEntry.Type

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
  routeId: Schema.NullOr(Schema.String),
  /** Whether the HTML has the screen drawn, or only the page around it (the client draws it). */
  rendered: Schema.Boolean,
  entries: Schema.Array(ShippedEntry),
})
export type ServerPayload = typeof ServerPayload.Type

/** The id of the payload's script: what `WebRouter.layer({ hydrate })` reads by default. */
export const PAYLOAD_ID = "router-state"
