import * as Cache from "@adeptus/core/cache"
import { marketStatus } from "./app"
import { marketReads } from "./data.server"

// Server-only services. This module never reaches the browser.
/** The Coinbase reads, built once for the server: its HTTP client and the three queries. */
export const appLayer = marketReads

export const options = {
  // A market's detail is composed of two reads. Each request keeps what it read in a
  // memory cache of its own, so the detail never asks Coinbase twice for one answer.
  cache: Cache.memory,
  // The data endpoints answer a market's failure with the same status as its page.
  queryStatus: marketStatus,
}
