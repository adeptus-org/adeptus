import { Option, Schema } from "effect"
import { Journal } from "@adeptus/core"

const decode = Schema.decodeUnknownSync(Journal.RouterEvent)

/** Replay can use these values locally. Never retain them in DevTools or on its bridge. */
export const withoutActionFields = (event: Journal.RouterEvent): Journal.RouterEvent => {
  if (event._tag !== "ActionRun" || !("fields" in event)) return event
  const { fields: _, ...safe } = event
  return { ...safe, fieldsRedacted: true }
}

// Transport-safe subset. Drop payloads, fields, causes and redirect targets.
// Opaque labels keep distinct cache keys pairable without publishing their inputs.
const fields = new Set([
  "_tag",
  "at",
  "seq",
  "origin",
  "navigation",
  "route",
  "kind",
  "by",
  "outcome",
  "screen",
  "run",
  "status",
  "intent",
  "fieldsRedacted",
  "millis",
  "simulatedMillis",
  "phase",
  "plan",
  "action",
  "screenId",
  "entries",
  "pending",
  "adopted",
  "patches",
  "mutations",
  "listenerChanges",
  "refChanges",
  "epoch",
  "depth",
  "fiberId",
  "stale",
  "source",
  "resource",
  "query",
  "storable",
  "forced",
  "transport",
  "scopeId",
  "channelId",
  "attempt",
  "messages",
  "replayed",
  "firstSequence",
  "lastSequence",
  "missing",
  "elapsedMs",
  "cacheLayer",
  "fetchStatus",
  "originStatus",
  "representation",
])

/** Session-local aliases. Bound the index even for long-running SSR processes. */
const aliasesFor = (prefix: string) => {
  const aliases = new Map<string, string>()
  let next = 0
  return (value: string) =>
    Option.getOrElse(Option.fromUndefinedOr(aliases.get(value)), () => {
      const name = `${prefix}-${++next}`
      for (const key of Option.toArray(
        Option.filter(Option.fromUndefinedOr(aliases.keys().next().value), () => aliases.size >= 4096),
      ))
        aliases.delete(key)
      aliases.set(value, name)
      return name
    })
}

export const makeMetadata = () => {
  const alias = aliasesFor("key")
  const pageKey = (key: string | null) => Option.getOrNull(Option.map(Option.fromNullOr(key), alias))
  const operation = aliasesFor("op")
  return (event: Journal.RouterEvent): Journal.RouterEvent => {
    const safe = Object.fromEntries(Object.entries(withoutActionFields(event)).filter(([field]) => fields.has(field)))
    // Keep the event discriminant and required fields. Never project a missing
    // required field by falling back to the original event.
    return decode({
      ...safe,
      // The journal schema projects only the fixed timing fields and known phase names.
      ...(event._tag === "ActionRun" && event.server && { server: event.server }),
      ...(event.operationId !== undefined && { operationId: operation(event.operationId) }),
      ...(event.parentIds !== undefined && { parentIds: event.parentIds.map(operation) }),
      ...(event._tag === "KeysExpired" && { cause: event.cause }),
      ...("href" in event && { href: "/" }),
      ...("key" in event && { key: alias(event.key) }),
      ...(event._tag === "ScreenIdentityRecorded" && {
        reason: event.reason,
        previousScreenId: event.previousScreenId,
        previousRoute: event.previousRoute,
        nextRoute: event.nextRoute,
        previousKey: pageKey(event.previousKey),
        nextKey: pageKey(event.nextKey),
      }),
      ...("keys" in event && { keys: event.keys.map(alias) }),
      ...(event._tag === "HydrationDecided" && { render: "ssr", reason: "redacted" }),
      ...(event._tag === "RenderPhaseRecorded" && { label: event.phase }),
    })
  }
}
