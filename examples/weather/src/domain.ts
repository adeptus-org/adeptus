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
    region: "Andes · 2.640 m",
    lat: 4.711,
    lon: -74.0721,
    timezone: "America/Bogota",
    tagline: "Brisa andina y cielos cambiantes",
    fallbackTemp: 17,
    fallbackCode: 2,
    fallbackIsDay: true,
  },
  {
    slug: "tokyo",
    name: "Tokio",
    country: "Japón",
    region: "Kanto · Pacífico",
    lat: 35.6762,
    lon: 139.6503,
    timezone: "Asia/Tokyo",
    tagline: "Neón nocturno y brisa de bahía",
    fallbackTemp: 13,
    fallbackCode: 0,
    fallbackIsDay: false,
  },
  {
    slug: "reykjavik",
    name: "Reikiavik",
    country: "Islandia",
    region: "Atlántico Norte",
    lat: 64.1466,
    lon: -21.9426,
    timezone: "Atlantic/Reykjavik",
    tagline: "Aire ártico y nieve ligera",
    fallbackTemp: -2,
    fallbackCode: 73,
    fallbackIsDay: true,
  },
  {
    slug: "new-york",
    name: "Nueva York",
    country: "Estados Unidos",
    region: "Costa Este",
    lat: 40.7128,
    lon: -74.006,
    timezone: "America/New_York",
    tagline: "Horizonte eléctrico y lluvia pasajera",
    fallbackTemp: 9,
    fallbackCode: 61,
    fallbackIsDay: true,
  },
  {
    slug: "madrid",
    name: "Madrid",
    country: "España",
    region: "Meseta Central",
    lat: 40.4168,
    lon: -3.7038,
    timezone: "Europe/Madrid",
    tagline: "Sol seco y tardes doradas",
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
    tagline: "Brisa del estuario y tormentas de verano",
    fallbackTemp: 25,
    fallbackCode: 95,
    fallbackIsDay: true,
  },
  {
    slug: "sydney",
    name: "Sídney",
    country: "Australia",
    region: "Mar de Tasmania",
    lat: -33.8688,
    lon: 151.2093,
    timezone: "Australia/Sydney",
    tagline: "Cielo despejado sobre la bahía",
    fallbackTemp: 24,
    fallbackCode: 1,
    fallbackIsDay: true,
  },
  {
    slug: "zurich",
    name: "Zúrich",
    country: "Suiza",
    region: "Alpes · Lago",
    lat: 47.3769,
    lon: 8.5417,
    timezone: "Europe/Zurich",
    tagline: "Neblina alpina y aire cristalino",
    fallbackTemp: 6,
    fallbackCode: 45,
    fallbackIsDay: true,
  },
] as const

export const cityBySlug = (slug: string): CityMeta | undefined =>
  CITIES.find((city) => city.slug === slug)

export const CitySlug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9-]+$/),
)
export type CitySlug = typeof CitySlug.Type

export class WeatherError extends Schema.TaggedError<WeatherError>()("WeatherError", {
  message: Schema.String,
  kind: Schema.Literals(["not-found", "upstream", "timeout"]),
}) {}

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
      ? { label: "Cielo despejado", atmosphere: "clear-day", icon: "☀" }
      : { label: "Noche estrellada", atmosphere: "clear-night", icon: "☾" }
  }
  if (code === 1 || code === 2) {
    return isDay
      ? { label: "Parcialmente nublado", atmosphere: "cloudy", icon: "⛅" }
      : { label: "Nubes nocturnas", atmosphere: "clear-night", icon: "☁" }
  }
  if (code === 3) return { label: "Cielo cubierto", atmosphere: "cloudy", icon: "☁" }
  if (code === 45 || code === 48) return { label: "Neblina", atmosphere: "fog", icon: "🌫" }
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: code >= 63 || code >= 81 ? "Lluvia intensa" : "Lluvia ligera", atmosphere: "rain", icon: "🌧" }
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { label: "Nieve", atmosphere: "snow", icon: "❄" }
  }
  if (code >= 95) return { label: "Tormenta eléctrica", atmosphere: "storm", icon: "⛈" }
  return { label: "Variable", atmosphere: "cloudy", icon: "⛅" }
}

export const convertTemp = (tempC: number, unit: TempUnit): number =>
  unit === "F" ? Math.round((tempC * 9) / 5 + 32) : Math.round(tempC)

export const formatTemp = (tempC: number, unit: TempUnit): string =>
  `${convertTemp(tempC, unit)}°${unit}`

export const formatWind = (kmh: number, unit: TempUnit): string =>
  unit === "F" ? `${Math.round(kmh * 0.621371)} mph` : `${Math.round(kmh)} km/h`

export const aqiCategory = (aqi: number): { readonly category: string; readonly advice: string } => {
  if (aqi <= 50) return { category: "Excelente", advice: "Aire limpio, ideal para actividades al aire libre." }
  if (aqi <= 100) return { category: "Moderada", advice: "Calidad aceptable para la mayoría de personas." }
  if (aqi <= 150) return { category: "Sensible", advice: "Grupos sensibles deberían reducir esfuerzo intenso." }
  return { category: "Elevada", advice: "Conviene limitar exposición prolongada en exteriores." }
}
