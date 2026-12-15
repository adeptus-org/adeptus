/**
 * What a router did, as events: where it writes them (`RouterJournal`, off by default),
 * the sinks that keep or stream them, and the events' schemas (`RouterEvent`).
 */
export * from "./Journal"
export * from "./Event"
export { causalChain } from "./CausalChain"
export { decodeShipped } from "./Shipped"
