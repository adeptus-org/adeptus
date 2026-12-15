import { Schema } from "effect"
import { Query } from "@adeptus/core"
import {
  AirQuality,
  CitySlug,
  CitySummary,
  CityWeather,
  ExtendedForecast,
  WeatherError,
  WeatherFailure,
} from "./domain"

export class CitiesOverview extends Query.Service<CitiesOverview>()("weather/cities", {
  success: Schema.Array(CitySummary),
  error: WeatherFailure,
  staleTime: "2 minutes",
}) {}

export class CityWeatherQuery extends Query.Service<CityWeatherQuery>()("weather/city", {
  args: { slug: CitySlug },
  success: CityWeather,
  error: WeatherFailure,
  staleTime: "2 minutes",
}) {}

export class ExtendedForecastQuery extends Query.Service<ExtendedForecastQuery>()("weather/extended", {
  args: { slug: CitySlug },
  success: ExtendedForecast,
  error: WeatherFailure,
  staleTime: "10 minutes",
}) {}

export class AirQualityQuery extends Query.Service<AirQualityQuery>()("weather/air", {
  args: { slug: CitySlug },
  success: AirQuality,
  error: WeatherFailure,
  staleTime: "10 minutes",
}) {}

const onTransportError = () =>
  new WeatherError({ kind: "upstream", message: "Couldn’t connect to the weather service." })

export const citiesEndpoint = Query.endpoint(CitiesOverview, { path: "/_data/cities", onTransportError })
export const cityEndpoint = Query.endpoint(CityWeatherQuery, { path: "/_data/city", onTransportError })
export const extendedEndpoint = Query.endpoint(ExtendedForecastQuery, { path: "/_data/extended", onTransportError })
export const airEndpoint = Query.endpoint(AirQualityQuery, { path: "/_data/air", onTransportError })

export const queries = [citiesEndpoint, cityEndpoint, extendedEndpoint, airEndpoint] as const
export const weatherClient = Query.client(queries)
