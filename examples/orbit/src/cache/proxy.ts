import { Boolean as Bool, Match, Option, Predicate, Record } from "effect"
import { constVoid } from "effect/Function"
import CachePolicy from "http-cache-semantics"
import type { Policy, ProxyMode } from "./catalog"
import type { Origin, Probe, Reply } from "./origin"

type Entry = { readonly policy: CachePolicy; readonly sample: Reply }
export type ProxyReply = Reply<Reply["status"] | 504>

// RFC 9111 §4.2.4 overrides the client's willingness to accept stale data.
const requiresValidation = new Set<Policy>(["no-cache", "modified", "s-maxage", "must-revalidate", "proxy-revalidate"])

/** Application-level reverse proxy. The HTTP hop between the browser and the
 * probe itself is never cached. Only the inner origin representation can be. */
export const createProxy = (origin: Origin) => {
  const entries = new Map<string, Entry>()
  return (probe: Probe, now: number, mode: typeof ProxyMode.Type): ProxyReply => {
    const { policy, language } = probe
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
    const refresh = () => {
      const headers = Record.filter(decision?.revalidation?.headers ?? {}, Predicate.isString)
      const sample = origin.read(
        probe,
        {
          tag: headers["if-none-match"],
          modified: headers["if-modified-since"],
        },
        now,
      )
      // A forced validation of a fresh representation must still surface a
      // failed request unless that profile explicitly allows stale-if-error.
      const reply = Bool.match(sample.status === 503 && policy !== "stale-if-error", {
        onTrue: () => sample,
        onFalse: () => {
          const update = cached?.policy.revalidatedPolicy({ ...request, headers }, sample)
          const next = update?.policy ?? new CachePolicy(request, sample, { shared: true })
          const keep = Option.filter(Option.fromUndefinedOr(cached), () => update?.matches === true && !update.modified)
          const entry = {
            policy: next,
            sample: Option.match(keep, { onSome: (previous) => previous.sample, onNone: () => sample }),
          }
          Bool.match(next.storable(), { onTrue: () => entries.set(key, entry), onFalse: constVoid })
          return Option.match(keep, { onSome: () => serve(entry), onNone: () => sample })
        },
      })
      return { reply, status: sample.status }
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
    const hit = Option.filter(Option.fromUndefinedOr(cached), () => decision?.response !== undefined)
    return Match.value(mode).pipe(
      Match.when("no-store", () => mark(origin.read(probe, {}, now), "BYPASS")),
      Match.when(
        (value) => value === "only-if-cached" && Option.isNone(hit),
        () => mark({ status: 504, headers: { "cache-control": "no-store" } }, "MISS"),
      ),
      Match.orElse(() =>
        Option.match(hit, {
          onSome: (entry) => {
            Bool.match(Boolean(decision?.revalidation) && mode !== "only-if-cached", {
              onTrue: () => queueMicrotask(refresh),
              onFalse: constVoid,
            })
            return mark(serve(entry), Bool.match(entry.policy.stale(), { onTrue: () => "STALE", onFalse: () => "HIT" }))
          },
          onNone: () => {
            const { reply, status } = refresh()
            const outcome = Match.value(status).pipe(
              Match.when(304, () => "REVALIDATED"),
              Match.when(503, () =>
                Bool.match(reply.status === 200, { onTrue: () => "STALE-IF-ERROR", onFalse: () => "ERROR" }),
              ),
              Match.orElse(() => Bool.match(entries.has(key), { onTrue: () => "MISS", onFalse: () => "BYPASS" })),
            )
            return mark(reply, outcome)
          },
        }),
      ),
    )
  }
}
