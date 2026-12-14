import { Effect, Schema } from "effect"
import { Route, Router } from "@adeptus/core"
import { AirQualityQuery, CitiesOverview, CityWeatherQuery, ExtendedForecastQuery } from "./data"
import { CitySlug, ForecastTab, WeatherError, weatherStatus } from "./domain"
import { CityControls, ShellControls } from "./controls"

const cityParams = Schema.Struct({ slug: CitySlug })
const citySearch = Schema.Struct({ tab: Schema.optionalKey(ForecastTab) })

export const shell = Route.define({
  id: "weather-shell",
  query: () => Route.query(CitiesOverview, {}),
  provides: ShellControls.layer,
})

export const overview = Route.define({
  id: "weather-overview",
  query: () => Route.query(CitiesOverview, {}),
  persist: true,
  commit: "when-ready",
})

export const city = Route.define({
  id: "weather-city",
  params: cityParams,
  search: citySearch,
  provides: ({ params }) => CityControls.layer(params.slug),
  query: ({ params }) => Route.query(CityWeatherQuery, params),
  resources: ({ params }) => ({
    extended: Route.query(ExtendedForecastQuery, params),
    air: Route.query(AirQualityQuery, params),
  }),
  persist: true,
  commit: "when-ready",
  // An unknown city is a 404, as the city's data endpoint answers it.
  errorStatus: (error) => error instanceof WeatherError ? weatherStatus(error) : undefined,
  actions: ({ action }) => ({
    refresh: action({
      run: ({ params }) =>
        Effect.gen(function*() {
          yield* CityWeatherQuery.invalidate(params)
          yield* CityWeatherQuery.get(params)
        }),
      invalidates: ({ params }) => [
        Route.query(ExtendedForecastQuery, params),
        Route.query(AirQualityQuery, params),
      ],
    }),
  }),
})

export class WeatherRouter extends Router.Service<WeatherRouter>()(
  "weather/Router",
  Route.tree([
    {
      path: "/",
      layout: shell,
      index: overview,
      children: [{ path: "city/:slug", route: city }],
    },
  ]),
) {}
