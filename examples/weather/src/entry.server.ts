import { Match } from "effect"
import * as Cache from "@adeptus/core/cache"
import { createServerEntry } from "@adeptus/core/server"
import { app } from "./app"
import { queries } from "./data"
import { weatherReads } from "./data.server"
import type { WeatherError } from "./domain"

const status = ({ kind }: WeatherError) => Match.value(kind).pipe(
  Match.when("not-found", () => 404),
  Match.when("timeout", () => 504),
  Match.when("upstream", () => 502),
  Match.exhaustive,
)

export const { render, handleRequest, apiPrefixes, dispose } = createServerEntry(app, {
  queries,
  queryStatus: status,
  // Stateless reads over one HTTP client: built once for the server.
  appLayer: weatherReads,
  cache: Cache.memory,
  scriptNonce: import.meta.env.PROD,
})
