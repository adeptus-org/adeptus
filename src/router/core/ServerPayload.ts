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

/** What a shipped entry names instead of a query when it is a load's output
 * (`Route.output`): the route whose load it is, decoded with that load's schema. */
export const outputOf = (routeId: string) => `route:${routeId}`

/** The shorter of two lifetimes: fresh, and usable, for as long as both are
 * (`usableFor: null` is as long as nothing replaces it). */
export const shorter = (a: Lifetime, b: Lifetime): Lifetime => ({
  freshFor: Math.min(a.freshFor, b.freshFor),
  usableFor: a.usableFor === null ? b.usableFor : b.usableFor === null ? a.usableFor : Math.min(a.usableFor, b.usableFor),
})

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
  /** The entries the server is still loading for this screen (its resources that are
   * queries), each sent later in the same response (`LateEntry`): the client waits
   * for them instead of asking for them, until the response ends. */
  pending: Schema.Array(Schema.Struct({ key: Schema.String, query: Schema.String })),
})
export type ServerPayload = typeof ServerPayload.Type

/** The id of the payload's script: what `WebRouter.layer({ hydrate })` reads by default. */
export const PAYLOAD_ID = "router-state"

/**
 * An entry sent after the first screen, in the same response, once the server has it:
 * the render and the session it belongs to (one of another is never adopted), and the
 * entry itself, its result encoded with its query's JSON codecs (an error too).
 */
export const LateEntry = Schema.Struct({
  render: Schema.String,
  identity: Schema.String,
  entry: ShippedEntry,
})
export type LateEntry = typeof LateEntry.Type

/** Where a page collects the late entries as they arrive, from its first byte on, for
 * the router to take when it starts and after. */
export const LATE_QUEUE = "__effectRouterLate"

/**
 * The first script of a page rendered with late entries: a queue that keeps each one
 * as its script arrives (`take`), and says when the response has ended (`end`, sent
 * last, or the document's own end if the response was cut). A classic script in
 * line, so it runs at once, before any module; the router's own module then takes
 * what it holds and listens for the rest.
 */
export const lateQueueScript = `(function(){var q=self.${LATE_QUEUE}={items:[],ended:false,listeners:[],` +
  `take:function(s){var t=s.previousElementSibling.textContent;q.items.push(t);q.listeners.forEach(function(l){l(t)})},` +
  `end:function(){if(q.ended)return;q.ended=true;q.listeners.forEach(function(l){l(null)})}};` +
  `document.addEventListener("DOMContentLoaded",function(){q.end()})})()`
