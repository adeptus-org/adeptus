/**
 * What a router did, as events: where it writes them (`RouterJournal`, off by default),
 * the sinks that keep or stream them, and the events' schemas (`RouterEvent`).
 *
 * @since 0.1.0
 * @category Inspection
 */
export * from "./Journal"
export * from "./Event"
export { causalChain } from "./CausalChain"
export { decodeShipped } from "./Shipped"
