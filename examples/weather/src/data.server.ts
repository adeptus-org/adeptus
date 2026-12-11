import { Effect, Layer, Schema } from "effect"
import {
  AirQuality,
  aqiCategory,
  CITIES,
  cityBySlug,
  type CityMeta,
  type CitySummary,
  type CityWeather,
  type DailyPoint,
  type ExtendedForecast,
  type HourlyPoint,
  WeatherError,
} from "./domain"
import { AirQualityQuery, CitiesOverview, CityWeatherQuery, ExtendedForecastQuery } from "./data"

const FETCH_TIMEOUT_MS = 3500

const fetchJson = (url: string) =>
  Effect.tryPromise({
    try: async (signal) => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
      const onAbort = () => controller.abort()
      signal.addEventListener("abort", onAbort, { once: true })
      try {
        const res = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return (await res.json()) as unknown
      } finally {
        clearTimeout(timer)
        signal.removeEventListener("abort", onAbort)
      }
    },
    catch: (cause) =>
      new WeatherError({
        kind: "upstream",
        message: cause instanceof Error ? cause.message : "No se pudo consultar el servicio meteorológico",
      }),
  })

const OpenMeteoForecast = Schema.Struct({
  current: Schema.Struct({
    time: Schema.String,
    temperature_2m: Schema.Number,
    apparent_temperature: Schema.Number,
    relative_humidity_2m: Schema.Number,
    wind_speed_10m: Schema.Number,
    weather_code: Schema.Number,
    is_day: Schema.Number,
  }),
  hourly: Schema.Struct({
    time: Schema.Array(Schema.String),
    temperature_2m: Schema.Array(Schema.Number),
    apparent_temperature: Schema.Array(Schema.Number),
    precipitation_probability: Schema.Array(Schema.NullOr(Schema.Number)),
    wind_speed_10m: Schema.Array(Schema.Number),
    relative_humidity_2m: Schema.Array(Schema.Number),
    uv_index: Schema.Array(Schema.NullOr(Schema.Number)),
    weather_code: Schema.Array(Schema.Number),
    is_day: Schema.Array(Schema.Number),
  }),
})

const OpenMeteoDaily = Schema.Struct({
  daily: Schema.Struct({
    time: Schema.Array(Schema.String),
    weather_code: Schema.Array(Schema.Number),
    temperature_2m_max: Schema.Array(Schema.Number),
    temperature_2m_min: Schema.Array(Schema.Number),
    precipitation_probability_max: Schema.Array(Schema.NullOr(Schema.Number)),
    wind_speed_10m_max: Schema.Array(Schema.Number),
    uv_index_max: Schema.Array(Schema.NullOr(Schema.Number)),
    sunrise: Schema.Array(Schema.String),
    sunset: Schema.Array(Schema.String),
  }),
})

const OpenMeteoAir = Schema.Struct({
  current: Schema.Struct({
    us_aqi: Schema.NullOr(Schema.Number),
    pm2_5: Schema.NullOr(Schema.Number),
    pm10: Schema.NullOr(Schema.Number),
    ozone: Schema.NullOr(Schema.Number),
    uv_index: Schema.NullOr(Schema.Number),
  }),
})

const formatHourLabel = (iso: string, index: number): string => {
  if (index === 0) return "Ahora"
  const hh = iso.slice(11, 16)
  return hh || `+${index}h`
}

const dayFormatter = new Intl.DateTimeFormat("es-ES", { weekday: "long", timeZone: "UTC" })
const shortDateFormatter = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "UTC" })

const capitalize = (s: string) => (s.length > 0 ? s[0].toUpperCase() + s.slice(1) : s)

const fallbackHourly = (city: CityMeta): ReadonlyArray<HourlyPoint> => {
  const baseHour = city.fallbackIsDay ? 14 : 21
  const codes = [city.fallbackCode, city.fallbackCode, 2, 1, 0, 2, 61, 3, 2, 1, 0, 0]
  return Array.from({ length: 24 }, (_, i) => {
    const hour = (baseHour + i) % 24
    const isDay = hour >= 6 && hour <= 18
    const wave = Math.sin(((hour - 6) / 24) * Math.PI * 2) * 3.5
    const tempC = Math.round((city.fallbackTemp + wave) * 10) / 10
    const code = i === 0 ? city.fallbackCode : codes[i % codes.length]
    const precipProb = code >= 61 ? 68 : code === 2 || code === 3 ? 25 : 8
    return {
      hourIndex: i,
      time: `2026-12-11T${String(hour).padStart(2, "0")}:00`,
      label: i === 0 ? "Ahora" : `${String(hour).padStart(2, "0")}:00`,
      tempC,
      apparentC: Math.round((tempC - 1.1) * 10) / 10,
      precipProb,
      windKmh: Math.round(10 + ((i * 3 + city.name.length) % 16)),
      humidity: Math.round(52 + ((i * 5 + city.name.length * 3) % 34)),
      uvIndex: isDay ? Math.max(1, Math.round(Math.sin(((hour - 6) / 12) * Math.PI) * 8)) : 0,
      code,
      isDay,
    }
  })
}

const fallbackCityWeather = (city: CityMeta): CityWeather => {
  const hourly = fallbackHourly(city)
  return {
    slug: city.slug,
    name: city.name,
    country: city.country,
    region: city.region,
    tagline: city.tagline,
    timezone: city.timezone,
    updatedAt: new Date().toISOString().slice(11, 16) + " UTC",
    source: "fallback",
    current: hourly[0],
    hourly,
  }
}

const fallbackExtended = (city: CityMeta): ExtendedForecast => {
  const codes = [city.fallbackCode, 2, 61, 1, 0, 3, 2]
  const base = Date.now()
  const days: Array<DailyPoint> = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(base + i * 86_400_000)
    const iso = date.toISOString().slice(0, 10)
    const code = codes[i % codes.length]
    return {
      date: iso,
      dayName: i === 0 ? "Hoy" : i === 1 ? "Mañana" : capitalize(dayFormatter.format(date)),
      shortDate: shortDateFormatter.format(date),
      code,
      minC: Math.round(city.fallbackTemp - 4 + (i % 3)),
      maxC: Math.round(city.fallbackTemp + 4 + ((i + 1) % 4)),
      precipProb: code >= 61 ? 70 : code >= 2 ? 30 : 10,
      windMaxKmh: Math.round(14 + ((i * 4 + city.name.length) % 18)),
      uvMax: Math.max(2, 5 + (i % 5)),
      sunrise: "06:08",
      sunset: "18:14",
    }
  })
  return { slug: city.slug, days }
}

const fallbackAir = (city: CityMeta): AirQuality => {
  const usAqi = 24 + ((city.name.length * 11) % 62)
  const { category, advice } = aqiCategory(usAqi)
  return {
    slug: city.slug,
    usAqi,
    pm25: Math.round((usAqi * 0.24) * 10) / 10,
    pm10: Math.round((usAqi * 0.48) * 10) / 10,
    ozone: Math.round(42 + (usAqi % 28)),
    uvNow: city.fallbackIsDay ? 6 : 0,
    category,
    advice,
  }
}

const readCityWeather = Effect.fn("weather.readCity")(function*(city: CityMeta): Effect.fn.Return<CityWeather, WeatherError> {
  const params = new URLSearchParams({
    latitude: String(city.lat),
    longitude: String(city.lon),
    timezone: city.timezone,
    forecast_hours: "24",
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
    hourly: "temperature_2m,apparent_temperature,precipitation_probability,wind_speed_10m,relative_humidity_2m,uv_index,weather_code,is_day",
  })
  const live = yield* fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(OpenMeteoForecast)(raw).pipe(
        Effect.mapError((issue) => new WeatherError({ kind: "upstream", message: issue.message })),
      )),
    Effect.map((data): CityWeather => {
      const count = Math.min(24, data.hourly.time.length)
      const hourly: Array<HourlyPoint> = Array.from({ length: count }, (_, i) => ({
        hourIndex: i,
        time: data.hourly.time[i],
        label: formatHourLabel(data.hourly.time[i], i),
        tempC: data.hourly.temperature_2m[i],
        apparentC: data.hourly.apparent_temperature[i],
        precipProb: data.hourly.precipitation_probability[i] ?? 0,
        windKmh: data.hourly.wind_speed_10m[i],
        humidity: data.hourly.relative_humidity_2m[i],
        uvIndex: Math.round((data.hourly.uv_index[i] ?? 0) * 10) / 10,
        code: data.hourly.weather_code[i],
        isDay: data.hourly.is_day[i] === 1,
      }))
      const current: HourlyPoint = {
        hourIndex: 0,
        time: data.current.time,
        label: "Ahora",
        tempC: data.current.temperature_2m,
        apparentC: data.current.apparent_temperature,
        precipProb: hourly[0]?.precipProb ?? 0,
        windKmh: data.current.wind_speed_10m,
        humidity: data.current.relative_humidity_2m,
        uvIndex: hourly[0]?.uvIndex ?? 0,
        code: data.current.weather_code,
        isDay: data.current.is_day === 1,
      }
      if (hourly.length > 0) hourly[0] = current
      return {
        slug: city.slug,
        name: city.name,
        country: city.country,
        region: city.region,
        tagline: city.tagline,
        timezone: city.timezone,
        updatedAt: data.current.time.slice(11, 16),
        source: "live",
        current,
        hourly: hourly.length > 0 ? hourly : fallbackHourly(city),
      }
    }),
    Effect.catch(() => Effect.succeed(fallbackCityWeather(city))),
  )
  return live
})

const readExtended = Effect.fn("weather.readExtended")(function*(city: CityMeta): Effect.fn.Return<ExtendedForecast, WeatherError> {
  const params = new URLSearchParams({
    latitude: String(city.lat),
    longitude: String(city.lon),
    timezone: city.timezone,
    forecast_days: "7",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,uv_index_max,sunrise,sunset",
  })
  return yield* fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(OpenMeteoDaily)(raw).pipe(
        Effect.mapError((issue) => new WeatherError({ kind: "upstream", message: issue.message })),
      )),
    Effect.map((data): ExtendedForecast => ({
      slug: city.slug,
      days: data.daily.time.map((iso, i): DailyPoint => {
        const date = new Date(`${iso}T12:00:00Z`)
        return {
          date: iso,
          dayName: i === 0 ? "Hoy" : i === 1 ? "Mañana" : capitalize(dayFormatter.format(date)),
          shortDate: shortDateFormatter.format(date),
          code: data.daily.weather_code[i],
          minC: Math.round(data.daily.temperature_2m_min[i]),
          maxC: Math.round(data.daily.temperature_2m_max[i]),
          precipProb: Math.round(data.daily.precipitation_probability_max[i] ?? 0),
          windMaxKmh: Math.round(data.daily.wind_speed_10m_max[i]),
          uvMax: Math.round((data.daily.uv_index_max[i] ?? 0) * 10) / 10,
          sunrise: data.daily.sunrise[i]?.slice(11, 16) ?? "06:10",
          sunset: data.daily.sunset[i]?.slice(11, 16) ?? "18:10",
        }
      }),
    })),
    Effect.catch(() => Effect.succeed(fallbackExtended(city))),
  )
})

const readAir = Effect.fn("weather.readAir")(function*(city: CityMeta): Effect.fn.Return<AirQuality, WeatherError> {
  const params = new URLSearchParams({
    latitude: String(city.lat),
    longitude: String(city.lon),
    timezone: city.timezone,
    current: "us_aqi,pm2_5,pm10,ozone,uv_index",
  })
  return yield* fetchJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${params}`).pipe(
    Effect.flatMap((raw) =>
      Schema.decodeUnknownEffect(OpenMeteoAir)(raw).pipe(
        Effect.mapError((issue) => new WeatherError({ kind: "upstream", message: issue.message })),
      )),
    Effect.map((data): AirQuality => {
      const usAqi = Math.round(data.current.us_aqi ?? 32)
      const { category, advice } = aqiCategory(usAqi)
      return {
        slug: city.slug,
        usAqi,
        pm25: Math.round((data.current.pm2_5 ?? 7.2) * 10) / 10,
        pm10: Math.round((data.current.pm10 ?? 14.5) * 10) / 10,
        ozone: Math.round(data.current.ozone ?? 48),
        uvNow: Math.round((data.current.uv_index ?? 0) * 10) / 10,
        category,
        advice,
      }
    }),
    Effect.catch(() => Effect.succeed(fallbackAir(city))),
  )
})

const readOverview = Effect.fn("weather.readOverview")(function*(): Effect.fn.Return<ReadonlyArray<CitySummary>, WeatherError> {
  const results = yield* Effect.forEach(
    CITIES,
    (city) =>
      readCityWeather(city).pipe(
        Effect.map((w): CitySummary => ({
          slug: w.slug,
          name: w.name,
          country: w.country,
          region: w.region,
          tagline: w.tagline,
          tempC: w.current.tempC,
          windKmh: w.current.windKmh,
          humidity: w.current.humidity,
          code: w.current.code,
          isDay: w.current.isDay,
          source: w.source,
        })),
      ),
    { concurrency: 4 },
  )
  return results
})

const requireCity = (slug: string) => {
  const city = cityBySlug(slug)
  return city
    ? Effect.succeed(city)
    : Effect.fail(new WeatherError({ kind: "not-found", message: `No encontramos la ciudad "${slug}".` }))
}

export const weatherReads = Layer.mergeAll(
  CitiesOverview.toLayer(() => readOverview()),
  CityWeatherQuery.toLayer(({ slug }) => Effect.flatMap(requireCity(slug), readCityWeather)),
  ExtendedForecastQuery.toLayer(({ slug }) => Effect.flatMap(requireCity(slug), readExtended)),
  AirQualityQuery.toLayer(({ slug }) => Effect.flatMap(requireCity(slug), readAir)),
)
