import * as Cache from "@adeptus/core/cache"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { queries } from "./data"
import { weatherReads } from "./data.server"
import { weatherStatus } from "./domain"

export const { render, handleRequest, apiPrefixes, dispose } = createServerEntry(app, {
  queries,
  queryStatus: weatherStatus,
  // Stateless reads over one HTTP client: built once for the server.
  appLayer: weatherReads,
  cache: Cache.memory,
  scriptNonce: import.meta.env.PROD,
})
