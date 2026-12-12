import { Effect, Schema } from "effect"
import { Route, Router } from "effect-router"
import { AirQualityQuery, CitiesOverview, CityWeatherQuery, ExtendedForecastQuery } from "./data"
import { CitySlug } from "./domain"
import { CityStudioUi, WeatherPrefs } from "./services"

const cityParams = Schema.Struct({ slug: CitySlug })
export const ForecastTab = Schema.Literals(["hourly", "daily", "air"])
export type ForecastTab = typeof ForecastTab.Type
const citySearch = Schema.Struct({ tab: Schema.optionalKey(ForecastTab) })

export const shell = Route.define({
  id: "weather-shell",
  load: () => Route.query(CitiesOverview, {}),
  provides: [WeatherPrefs.layer],
})

export const overview = Route.define({
  id: "weather-overview",
  load: () => Route.query(CitiesOverview, {}),
  persist: true,
  commit: "when-ready",
})

export const cityLayout = Route.define({
  id: "weather-city-layout",
  provides: [CityStudioUi.layer],
})

export const city = Route.define({
  id: "weather-city",
  params: cityParams,
  search: citySearch,
  load: ({ params }) => Route.query(CityWeatherQuery, params),
  resources: ({ params }) => ({
    extended: Route.query(ExtendedForecastQuery, params),
    air: Route.query(AirQualityQuery, params),
  }),
  persist: true,
  commit: "when-ready",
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
      children: [
        {
          path: "city",
          layout: cityLayout,
          children: [{ path: ":slug", route: city }],
        },
      ],
    },
  ]),
) {}
