import * as Cache from "@adeptus/core/cache"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { queries } from "./data"
import { weatherReads } from "./data.server"

export const { render, handleRequest, apiPrefixes, dispose } = createServerEntry(app, {
  queries,
  // Stateless reads over one HTTP client: built once per server entry.
  appLayer: weatherReads,
  cache: Cache.memory,
  scriptNonce: import.meta.env.PROD,
})
