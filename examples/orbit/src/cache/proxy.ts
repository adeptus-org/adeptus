import { Match, Option, Predicate, Record } from "effect"
import CachePolicy from "http-cache-semantics"
import type { Language, Policy, ProxyMode } from "./catalog"
import type { Origin, Reply } from "./origin"

type Entry = { readonly policy: CachePolicy; readonly sample: Reply }
export type ProxyReply = Reply<Reply["status"] | 504>

// RFC 9111 §4.2.4 overrides the client's willingness to accept stale data.
const requiresValidation = new Set<Policy>(["no-cache", "modified", "s-maxage", "must-revalidate", "proxy-revalidate"])

/** Application-level reverse proxy. The HTTP hop between the browser and the
 * probe itself is never cached. Only the inner origin representation can be. */
export const createProxy = (origin: Origin) => {
  const entries = new Map<string, Entry>()
  return (policy: Policy, language: typeof Language.Type, now: number, mode: typeof ProxyMode.Type): ProxyReply => {
    const key = policy === "vary" ? policy + language : policy
    const ignore = mode === "default" || (mode === "max-stale=60" && requiresValidation.has(policy))
    const request = {
      url: "/" + policy,
      method: "GET",
      headers: { "accept-language": language, "cache-control": ignore ? "" : mode },
    }
    const cached = entries.get(key)
    const decision = cached?.policy.evaluateRequest(request)
    const serve = (entry: Entry): Reply => ({
      ...entry.sample,
      headers: Record.filter(entry.policy.responseHeaders(), Predicate.isString),
    })
    const refresh = (): Reply => {
      const headers = Record.filter(decision?.revalidation?.headers ?? {}, Predicate.isString)
      const sample = origin.read(
        policy,
        language,
        {
          tag: headers["if-none-match"],
          modified: headers["if-modified-since"],
        },
        now,
      )
      // A forced validation of a fresh representation must still surface a
      // failed request unless that profile explicitly allows stale-if-error.
      if (sample.status === 503 && policy !== "stale-if-error") return sample
      const update = cached?.policy.revalidatedPolicy({ ...request, headers }, sample)
      const next = update?.policy ?? new CachePolicy(request, sample, { shared: true })
      const keep = cached && update?.matches && !update.modified
      const entry = { policy: next, sample: keep ? cached.sample : sample }
      if (next.storable()) entries.set(key, entry)
      return keep ? serve(entry) : sample
    }
    const mark = (reply: ProxyReply, outcome: string): ProxyReply => ({
      ...reply,
      headers: {
        ...reply.headers,
        "x-orbit-proxy": outcome,
        "x-orbit-policy": reply.headers["cache-control"] ?? (reply.headers.expires ? "Expires" : "heuristic"),
        "x-orbit-request": mode,
        "cache-control": "no-store",
      },
    })
    if (mode === "no-store") return mark(origin.read(policy, language, {}, now), "BYPASS")
    const hit = Option.filter(Option.fromUndefinedOr(cached), () => decision?.response !== undefined)
    return Option.match(hit, {
      onSome: (entry) => {
        if (decision?.revalidation && mode !== "only-if-cached") queueMicrotask(refresh)
        return mark(serve(entry), entry.policy.stale() ? "STALE" : "HIT")
      },
      onNone: () => {
        if (mode === "only-if-cached") return mark({ status: 504, headers: { "cache-control": "no-store" } }, "MISS")
        const reply = refresh()
        const outcome = Match.value(origin.report().last?.status).pipe(
          Match.when(304, () => "REVALIDATED"),
          Match.when(503, () => (reply.status === 200 ? "STALE-IF-ERROR" : "ERROR")),
          Match.orElse(() => (entries.has(key) ? "MISS" : "BYPASS")),
        )
        return mark(reply, outcome)
      },
    })
  }
}
