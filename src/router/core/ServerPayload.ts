import { Schema } from "effect"
import { Dehydrated } from "./QueryHydration"

/**
 * What a server's render hands the page it renders, in a `<script type="application/json">`:
 * the screen it drew, and the query cache's settled entries (the `~query` of
 * `effect/ui`). The client hydrates the cache with them and draws the same screen at
 * once, without the network.
 */
export const ServerPayload = Schema.Struct({
  /** The address rendered: the client hydrates only if it is still there. */
  href: Schema.String,
  status: Schema.Number,
  screen: Schema.Literals(["Loading", "Ready", "Failed", "Invalid", "NotFound"]),
  routeId: Schema.NullOr(Schema.String),
  /** Whether the HTML has the screen drawn, or only the page around it (the client draws it). */
  rendered: Schema.Boolean,
  query: Dehydrated,
})
export type ServerPayload = typeof ServerPayload.Type

/** The id of the payload's script: what `WebRouter.layer({ hydrate })` reads by default. */
export const PAYLOAD_ID = "router-state"

