import { Option, Predicate } from "effect"
import type { Inspector, Journal } from "effect-router"

const REDACTED_KEYS = new Set(["email", "token", "password", "passwd", "secret", "authorization", "apikey", "api_key", "cookie"])

/** Recursively redacts sensitive fields before exporting a shareable `.repro.json` pack. */
export const redactValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(redactValue)
  if (!Predicate.isObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACTED_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : redactValue(v)
  }
  return out
}

export interface ReproPack {
  readonly version: 1
  readonly createdAt: string
  readonly origin: string
  readonly href: string
  readonly events: ReadonlyArray<Journal.RouterEvent>
  readonly rules: ReadonlyArray<Inspector.ChaosRule>
  readonly cacheCount: number
}

export const buildReproPack = (options: {
  readonly events: ReadonlyArray<Journal.RouterEvent>
  readonly snapshot: Inspector.RouterInspectionSnapshot | null
  readonly origin: string
}): ReproPack => ({
  version: 1,
  createdAt: new Date().toISOString(),
  origin: options.origin,
  href: options.snapshot?.href ?? "/",
  events: options.events.map((e) => redactValue(e) as Journal.RouterEvent),
  rules: options.snapshot?.rules ?? [],
  cacheCount: options.snapshot?.cache.length ?? 0,
})

export const parseReproPack = (raw: string): Option.Option<ReproPack> => {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Predicate.isObject(parsed)) return Option.none()
    const rec = parsed as Record<string, unknown>
    if (rec.version !== 1 || !Array.isArray(rec.events)) return Option.none()
    return Option.some(parsed as unknown as ReproPack)
  } catch {
    return Option.none()
  }
}
