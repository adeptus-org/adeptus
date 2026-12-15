import { Schema } from "effect"

export const TempUnit = Schema.Literals(["C", "F"])
export type TempUnit = typeof TempUnit.Type

export const Atmosphere = Schema.Literals(["clear-day", "clear-night", "cloudy", "rain", "storm", "snow", "fog"])
export type Atmosphere = typeof Atmosphere.Type

export const ForecastTab = Schema.Literals(["hourly", "daily", "air"])
export type ForecastTab = typeof ForecastTab.Type

export interface CityMeta {
  readonly slug: string
  readonly name: string
  readonly country: string
  readonly region: string
  readonly lat: number
  readonly lon: number
  readonly timezone: string
  readonly tagline: string
  readonly fallbackTemp: number
  readonly fallbackCode: number
  readonly fallbackIsDay: boolean
}

export const CITIES: ReadonlyArray<CityMeta> = [
  {
    slug: "bogota",
    name: "Bogotá",
    country: "Colombia",
    region: "Andes · 2,640 m",
    lat: 4.711,
    lon: -74.0721,
    timezone: "America/Bogota",
    tagline: "Andean breezes and shifting skies",
    fallbackTemp: 17,
    fallbackCode: 2,
    fallbackIsDay: true,
  },
  {
    slug: "tokyo",
    name: "Tokyo",
    country: "Japan",
    region: "Kanto · Pacific coast",
    lat: 35.6762,
    lon: 139.6503,
    timezone: "Asia/Tokyo",
    tagline: "Neon nights and a breeze off the bay",
    fallbackTemp: 13,
    fallbackCode: 0,
    fallbackIsDay: false,
  },
  {
    slug: "reykjavik",
    name: "Reykjavík",
    country: "Iceland",
    region: "North Atlantic",
    lat: 64.1466,
    lon: -21.9426,
    timezone: "Atlantic/Reykjavik",
    tagline: "Arctic air and light snow",
    fallbackTemp: -2,
    fallbackCode: 73,
    fallbackIsDay: true,
  },
  {
    slug: "new-york",
    name: "New York",
    country: "United States",
    region: "East Coast",
    lat: 40.7128,
    lon: -74.006,
    timezone: "America/New_York",
    tagline: "A bright skyline and passing showers",
    fallbackTemp: 9,
    fallbackCode: 61,
    fallbackIsDay: true,
  },
  {
    slug: "madrid",
    name: "Madrid",
    country: "Spain",
    region: "Central Plateau",
    lat: 40.4168,
    lon: -3.7038,
    timezone: "Europe/Madrid",
    tagline: "Dry heat and golden afternoons",
    fallbackTemp: 21,
    fallbackCode: 0,
    fallbackIsDay: true,
  },
  {
    slug: "buenos-aires",
    name: "Buenos Aires",
    country: "Argentina",
    region: "Río de la Plata",
    lat: -34.6037,
    lon: -58.3816,
    timezone: "America/Argentina/Buenos_Aires",
    tagline: "Estuary breezes and summer storms",
    fallbackTemp: 25,
    fallbackCode: 95,
    fallbackIsDay: true,
  },
  {
    slug: "sydney",
    name: "Sydney",
    country: "Australia",
    region: "Tasman Sea",
    lat: -33.8688,
    lon: 151.2093,
    timezone: "Australia/Sydney",
    tagline: "Clear skies over the harbor",
    fallbackTemp: 24,
    fallbackCode: 1,
    fallbackIsDay: true,
  },
  {
    slug: "zurich",
    name: "Zurich",
    country: "Switzerland",
    region: "Alps · Lake Zurich",
    lat: 47.3769,
    lon: 8.5417,
    timezone: "Europe/Zurich",
    tagline: "Alpine mist and crisp air",
    fallbackTemp: 6,
    fallbackCode: 45,
    fallbackIsDay: true,
  },
] as const

export const cityBySlug = (slug: string): CityMeta | undefined => CITIES.find((city) => city.slug === slug)

export const CitySlug = Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/))
export type CitySlug = typeof CitySlug.Type

export class WeatherError extends Schema.TaggedError<WeatherError>()("WeatherError", {
  message: Schema.String,
  kind: Schema.Literals(["not-found", "upstream", "timeout"]),
}) {}

const answering = (kind: WeatherError["kind"], status: number) =>
  WeatherError.check(Schema.makeFilter((error) => error.kind === kind)).annotate({ httpApiStatus: status })

/** A failed read, as the queries declare it: one member for each HTTP status it answers
 * with, for a page and a data endpoint alike. An unknown city is a 404, a timeout a
 * 504, and Open-Meteo failing a 502. */
export const WeatherFailure = Schema.Union([
  answering("not-found", 404),
  answering("timeout", 504),
  WeatherError.annotate({ httpApiStatus: 502 }),
])

export const HourlyPoint = Schema.Struct({
  hourIndex: Schema.Number,
  time: Schema.String,
  label: Schema.String,
  tempC: Schema.Number,
  apparentC: Schema.Number,
  precipProb: Schema.Number,
  windKmh: Schema.Number,
  humidity: Schema.Number,
  uvIndex: Schema.Number,
  code: Schema.Number,
  isDay: Schema.Boolean,
})
export type HourlyPoint = typeof HourlyPoint.Type

export const CityWeather = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  country: Schema.String,
  region: Schema.String,
  tagline: Schema.String,
  timezone: Schema.String,
  updatedAt: Schema.String,
  source: Schema.Literals(["live", "fallback"]),
  current: HourlyPoint,
  hourly: Schema.Array(HourlyPoint),
})
export type CityWeather = typeof CityWeather.Type

export const CitySummary = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  country: Schema.String,
  region: Schema.String,
  tagline: Schema.String,
  tempC: Schema.Number,
  windKmh: Schema.Number,
  humidity: Schema.Number,
  code: Schema.Number,
  isDay: Schema.Boolean,
  source: Schema.Literals(["live", "fallback"]),
})
export type CitySummary = typeof CitySummary.Type

export const DailyPoint = Schema.Struct({
  date: Schema.String,
  dayName: Schema.String,
  shortDate: Schema.String,
  code: Schema.Number,
  minC: Schema.Number,
  maxC: Schema.Number,
  precipProb: Schema.Number,
  windMaxKmh: Schema.Number,
  uvMax: Schema.Number,
  sunrise: Schema.String,
  sunset: Schema.String,
})
export type DailyPoint = typeof DailyPoint.Type

export const ExtendedForecast = Schema.Struct({
  slug: Schema.String,
  days: Schema.Array(DailyPoint),
})
export type ExtendedForecast = typeof ExtendedForecast.Type

export const AirQuality = Schema.Struct({
  slug: Schema.String,
  usAqi: Schema.Number,
  pm25: Schema.Number,
  pm10: Schema.Number,
  ozone: Schema.Number,
  uvNow: Schema.Number,
  category: Schema.String,
  advice: Schema.String,
})
export type AirQuality = typeof AirQuality.Type

export interface WeatherDescriptor {
  readonly label: string
  readonly atmosphere: Atmosphere
  readonly icon: string
}

export const describeWeather = (code: number, isDay: boolean): WeatherDescriptor => {
  if (code === 0) {
    return isDay
      ? { label: "Clear skies", atmosphere: "clear-day", icon: "☀" }
      : { label: "Starry night", atmosphere: "clear-night", icon: "☾" }
  }
  if (code === 1 || code === 2) {
    return isDay
      ? { label: "Partly cloudy", atmosphere: "cloudy", icon: "⛅" }
      : { label: "Cloudy night", atmosphere: "clear-night", icon: "☁" }
  }
  if (code === 3) return { label: "Overcast", atmosphere: "cloudy", icon: "☁" }
  if (code === 45 || code === 48) return { label: "Mist", atmosphere: "fog", icon: "🌫" }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: code >= 63 || code >= 81 ? "Heavy rain" : "Light rain", atmosphere: "rain", icon: "🌧" }
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { label: "Snow", atmosphere: "snow", icon: "❄" }
  }
  if (code >= 95) return { label: "Thunderstorm", atmosphere: "storm", icon: "⛈" }
  return { label: "Changeable", atmosphere: "cloudy", icon: "⛅" }
}

export const convertTemp = (tempC: number, unit: TempUnit): number =>
  unit === "F" ? Math.round((tempC * 9) / 5 + 32) : Math.round(tempC)

export const formatTemp = (tempC: number, unit: TempUnit): string => `${convertTemp(tempC, unit)}°${unit}`

export const formatWind = (kmh: number, unit: TempUnit): string =>
  unit === "F" ? `${Math.round(kmh * 0.621371)} mph` : `${Math.round(kmh)} km/h`

export const aqiCategory = (aqi: number): { readonly category: string; readonly advice: string } => {
  if (aqi <= 50) return { category: "Excellent", advice: "Clean air, ideal for outdoor activities." }
  if (aqi <= 100) return { category: "Moderate", advice: "Air quality is acceptable for most people." }
  if (aqi <= 150) return { category: "Sensitive groups", advice: "Sensitive groups should reduce strenuous activity." }
  return { category: "High", advice: "Limit prolonged exposure outdoors." }
}
