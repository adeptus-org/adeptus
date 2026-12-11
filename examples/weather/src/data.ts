import { Layer, Schema } from "effect"
import { Query } from "effect-router"
import { AirQuality, CitySlug, CitySummary, CityWeather, ExtendedForecast, WeatherError } from "./domain"

export class CitiesOverview extends Query.Service<CitiesOverview>()("weather/cities", {
  success: Schema.Array(CitySummary),
  error: WeatherError,
  staleTime: "2 minutes",
}) {}

export class CityWeatherQuery extends Query.Service<CityWeatherQuery>()("weather/city", {
  args: { slug: CitySlug },
  success: CityWeather,
  error: WeatherError,
  staleTime: "2 minutes",
}) {}

export class ExtendedForecastQuery extends Query.Service<ExtendedForecastQuery>()("weather/extended", {
  args: { slug: CitySlug },
  success: ExtendedForecast,
  error: WeatherError,
  staleTime: "10 minutes",
}) {}

export class AirQualityQuery extends Query.Service<AirQualityQuery>()("weather/air", {
  args: { slug: CitySlug },
  success: AirQuality,
  error: WeatherError,
  staleTime: "10 minutes",
}) {}

const onTransportError = () =>
  new WeatherError({ kind: "upstream", message: "No se pudo conectar con el servidor meteorológico." })

export const citiesEndpoint = Query.endpoint(CitiesOverview, { path: "/_data/cities", onTransportError })
export const cityEndpoint = Query.endpoint(CityWeatherQuery, { path: "/_data/city", onTransportError })
export const extendedEndpoint = Query.endpoint(ExtendedForecastQuery, { path: "/_data/extended", onTransportError })
export const airEndpoint = Query.endpoint(AirQualityQuery, { path: "/_data/air", onTransportError })

export const weatherClient = Layer.mergeAll(
  CitiesOverview.toLayer(citiesEndpoint.fetch),
  CityWeatherQuery.toLayer(cityEndpoint.fetch),
  ExtendedForecastQuery.toLayer(extendedEndpoint.fetch),
  AirQualityQuery.toLayer(airEndpoint.fetch),
)
