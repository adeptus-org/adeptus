import { Match, Option } from "effect"
import { DataKey } from "../../core/Ids"
import type { RouterEvent } from "../../core/journal/Event"
import type { DocumentPayload } from "../../screen/DocumentPayload"
import { encodeShipped } from "../../core/journal/Shipped"

/** A page's payload as the server builds it: its journal's events as they were
 * written, before what the page may see of them is chosen. */
export type BuiltPayload = Omit<DocumentPayload, "journal"> & { readonly journal?: ReadonlyArray<RouterEvent> }

/** The server keeps its full diagnostics. Only timing, route and outcome metadata
 * enter the document, each event encoded (`ServerPayload.journal`). A payload's
 * public codecs are the sole path for values and errors. Unknown and client-only
 * events are excluded by default. */
export const withPublicJournal = (payload: BuiltPayload): DocumentPayload => {
  const { journal, ...rest } = payload
  if (journal === undefined || journal.length === 0) return rest
  const visible = new Map<string, DataKey>(
    [...payload.entries, ...payload.pending, ...(payload.initialData ?? [])].map(({ key }) => [key, key]),
  )
  // Keep starts, ends and cache hits correlated without disclosing arguments
  // of keys that were not sent with this document.
  const aliases = new Map<string, DataKey>()
  let nextId = 1
  const publicKey = (key: string) => {
    const existing = visible.get(key) ?? aliases.get(key)
    if (existing !== undefined) return existing
    while (visible.has(`[private ${nextId}]`)) nextId++
    const alias = DataKey.make(`[private ${nextId++}]`)
    aliases.set(key, alias)
    return alias
  }
  // A custom sink can supply arbitrary identifiers. Preserve only their
  // equality within this document, never the raw strings or trace attributes.
  const operations = new Map<string, string>()
  const alias = (id: string) => {
    const value = operations.get(id) ?? String(operations.size + 1)
    operations.set(id, value)
    return value
  }
  const project = (event: RouterEvent): ReadonlyArray<RouterEvent> => {
    const time = {
      seq: event.seq,
      at: event.at,
      origin: "server" as const,
      ...Option.match(Option.fromUndefinedOr(event.operationId), {
        onNone: () => ({}),
        onSome: (id) => ({ operationId: alias(id), parentIds: (event.parentIds ?? []).map(alias) }),
      }),
    }
    const keep = (event: RouterEvent) => [event]
    return Match.value(event).pipe(
      Match.tag("NavigationStarted", ({ _tag, navigation, kind, by }) =>
        keep({ ...time, _tag, navigation, kind, by, href: payload.href }),
      ),
      Match.tag("NavigationEnded", ({ _tag, navigation, outcome }) =>
        keep({ ...time, _tag, navigation, outcome, screen: payload.screen }),
      ),
      Match.tag("LoaderStarted", ({ _tag, route, key }) => keep({ ...time, _tag, route, key: publicKey(key) })),
      Match.tag("LoaderEnded", ({ _tag, route, key, millis, outcome }) =>
        keep({ ...time, _tag, route, key: publicKey(key), millis, outcome }),
      ),
      Match.tag("LoadJoined", ({ _tag, route, key }) => keep({ ...time, _tag, route, key: publicKey(key) })),
      Match.tag("CacheHit", ({ _tag, route, key, stale }) =>
        keep({ ...time, _tag, route, key: publicKey(key), stale }),
      ),
      Match.tag("KeysExpired", ({ _tag, cause, keys }) => keep({ ...time, _tag, cause, keys: keys.map(publicKey) })),
      Match.tag("GuardEvaluated", ({ _tag, route, outcome }) =>
        keep({ ...time, _tag, route, outcome, href: payload.href }),
      ),
      Match.tag("ScopeChanged", ({ _tag, route, action, millis }) =>
        keep({ ...time, _tag, route, action, ...(millis !== undefined ? { millis } : {}) }),
      ),
      Match.tag("ModuleLoaded", ({ _tag, route, millis }) => keep({ ...time, _tag, route, millis })),
      Match.tag("RenderPhaseRecorded", ({ _tag, phase, millis }) =>
        keep({ ...time, _tag, phase, millis, label: phase }),
      ),
      Match.orElse(() => []),
    )
  }
  return { ...rest, journal: encodeShipped(journal.flatMap(project)) }
}
