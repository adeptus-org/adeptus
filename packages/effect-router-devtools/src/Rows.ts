import { Boolean as Bool, Match, Option } from "effect"
import { Inspector, type Journal } from "effect-router"

const { drawDetails, phaseTitle, resourceDetails, resourceKind } = Inspector
type RouterEvent = Journal.RouterEvent

export { drawDetails }

/**
 * How the panel shows an event: one line, by kind, with what it says in a few words.
 * No DOM here: what a row reads is decided apart from where it is drawn.
 */
export type Kind = Inspector.TraceSpan["kind"]
export type Tone = Inspector.TraceSpan["tone"]

export interface Row {
  readonly kind: Kind
  readonly tag: string
  readonly title: string
  /** Optional fixed status/phase pill rendered separately from `title` (e.g. pending, done, apply, keep, ok). */
  readonly badge?: string | undefined
  readonly detail: string
  readonly tone: Tone
  /** Duration in milliseconds when known (e.g. finished navigation or loader), for waterfall bars. */
  readonly millis?: number | undefined
  /** Server-originated event carried over SSR hydration. */
  readonly origin?: "server" | "client" | undefined
}

/** What started an ongoing thing, by its event, so its end can say how long it took. */
export interface Starts {
  readonly navigation: (id: number) => number | undefined
  readonly action?: ((run: number) => number | undefined) | undefined
}

const elapsed = (start: number | undefined, end: number) =>
  Option.getOrUndefined(Option.map(Option.fromUndefinedOr(start), (at) => Math.max(0, Math.round(end - at))))

const loadTone = { success: "good", failure: "bad", interrupted: "muted" } as const
const actionTone = { pending: "neutral", done: "good", error: "bad", forgotten: "muted" } as const
const guardTone = { allow: "good", reused: "good", refuse: "bad", redirect: "neutral" } as const
const optimisticTone = { apply: "neutral", keep: "good", takeBack: "bad", failed: "bad", replaced: "muted" } as const
const scopeTitle = { opened: "route scope acquired", reused: "layout scope kept", closed: "route scope closed" }
const streamTone = { arrived: "good", expired: "muted", released: "bad" } as const
const resourceTone = { success: "neutral", failure: "bad", interrupted: "muted" } as const

export const rowOf = (event: RouterEvent, starts: Starts): Row =>
  Match.valueTags(event, {
    NavigationStarted: (e): Row => ({ kind: "navigation", tag: "nav", title: e.href, badge: e.kind, detail: `#${e.navigation}`, tone: "neutral", origin: e.origin }),
    NavigationEnded: (e): Row => {
      const millis = elapsed(starts.navigation(e.navigation), e.at)
      const took = Option.match(Option.fromUndefinedOr(millis), { onNone: () => "", onSome: (ms) => ` · ${ms}ms` })
      return {
        kind: "navigation",
        tag: "nav",
        title: Option.match(Option.fromUndefinedOr(e.screen), { onNone: () => "navigation", onSome: (screen) => `→ ${screen}` }),
        badge: e.outcome,
        detail: `#${e.navigation}${took}`,
        tone: Match.value(e.outcome).pipe(
          Match.when("committed", (): Tone => "good"),
          Match.when("failed", (): Tone => "bad"),
          Match.orElse((): Tone => "muted"),
        ),
        millis,
        origin: e.origin,
      }
    },
    LoaderStarted: (e): Row => ({ kind: "load", tag: "load", title: e.route, badge: "loading", detail: e.key, tone: "neutral", origin: e.origin }),
    LoaderEnded: (e): Row => ({
      kind: "load",
      tag: "load",
      title: e.route,
      badge: Bool.match(e.outcome === "success", { onTrue: () => "ok", onFalse: () => e.outcome }),
      detail: `${e.key} · ${Math.round(e.millis)}ms${Bool.match(Boolean(e.simulatedMillis), { onTrue: () => ` · ${e.simulatedMillis}ms simulated`, onFalse: () => "" })}`,
      tone: loadTone[e.outcome],
      millis: Math.max(0, Math.round(e.millis)),
      origin: e.origin,
    }),
    ActionRun: (e): Row => {
      const millis = Bool.match(e.status === "pending", {
        onTrue: () => undefined, onFalse: () => elapsed(starts.action?.(e.run), e.at),
      })
      return {
        kind: "action",
        tag: "action",
        title: e.intent,
        badge: e.status,
        detail: `run ${e.run} · ${e.route}`,
        tone: actionTone[e.status],
        millis,
        origin: e.origin,
      }
    },
    KeysExpired: (e): Row => ({ kind: "cache", tag: "stale", title: e.keys.join(", "), badge: "invalidated", detail: e.cause, tone: "neutral", origin: e.origin }),
    CacheHit: (e): Row => ({
      kind: "cache",
      tag: "hit",
      title: e.route,
      detail: e.key,
      ...Bool.match(e.stale, {
        onTrue: () => ({ badge: "stale hit", tone: "muted" } as const),
        onFalse: () => ({ badge: "cache hit", tone: "good" } as const),
      }),
      origin: e.origin,
    }),
    GuardEvaluated: (e): Row => ({
      kind: "guard",
      tag: "guard",
      title: Option.match(Option.fromUndefinedOr(e.target), { onNone: () => e.route, onSome: (target) => `${e.route} → ${target}` }),
      badge: e.outcome,
      detail: e.href,
      tone: guardTone[e.outcome],
      origin: e.origin,
    }),
    OptimisticUpdated: (e): Row => ({
      kind: "optimistic",
      tag: "opt",
      title: e.key,
      badge: e.phase,
      detail: `run ${e.run} · depth ${e.depth} · epoch ${e.epoch}`,
      tone: optimisticTone[e.phase],
      origin: e.origin,
    }),
    HydrationDecided: (e): Row => ({
      kind: "hydration",
      tag: "ssr",
      ...Bool.match(e.adopted, {
        onTrue: () => ({ title: `adopted (${e.entries} entries)`, badge: "adopted", tone: "good" } as const),
        onFalse: () => ({ title: `rejected · ${e.reason}`, badge: "rejected", tone: "bad" } as const),
      }),
      detail: `${e.href} · render ${e.render}${Bool.match(e.pending > 0, { onTrue: () => ` · ${e.pending} pending`, onFalse: () => "" })}`,
      origin: e.origin,
    }),
    ScopeChanged: (e): Row => {
      const base = scopeTitle[e.action]
      const svc = Bool.match(Boolean(e.services?.length), {
        onTrue: () => ` · provides ${e.services?.join(", ")}`, onFalse: () => "",
      })
      return {
        kind: "scope",
        tag: "scope",
        title: e.route,
        badge: e.action,
        detail: `${base}${svc}`,
        tone: Bool.match(e.action === "opened", { onTrue: (): Tone => "good", onFalse: (): Tone => "muted" }),
        millis: e.millis,
        origin: e.origin,
      }
    },
    LateEntrySettled: (e): Row => ({
      kind: "hydration",
      tag: "stream",
      title: e.query,
      badge: e.outcome,
      detail: e.key,
      tone: streamTone[e.outcome],
      millis: e.millis,
      origin: e.origin,
    }),
    ModuleLoaded: (e): Row => ({
      kind: "load",
      tag: "module",
      title: e.route,
      badge: "module",
      detail: "lazy view module",
      tone: "neutral",
      millis: e.millis,
      origin: e.origin,
    }),
    RouterPhaseRecorded: (e): Row => ({
      kind: "router", tag: "router", title: phaseTitle[e.phase], badge: e.label,
      detail: [e.phase, Option.match(Option.fromUndefinedOr(e.fiberId), { onNone: () => "", onSome: (id) => `fiber #${id}` })].filter(Boolean).join(" · "),
      tone: "neutral", millis: e.millis, origin: e.origin,
    }),
    ResourceReadRecorded: (e): Row => ({
      kind: resourceKind(e), tag: "resource", title: e.resource, badge: e.source,
      detail: [e.route, e.query, ...resourceDetails(e)].join(" · "),
      tone: resourceTone[e.outcome],
      millis: e.millis, origin: e.origin,
    }),
    RenderPhaseRecorded: (e): Row => ({
      kind: "dom",
      tag: e.phase,
      title: e.label,
      badge: e.phase,
      detail: [`${e.millis}ms`, ...drawDetails(e)].join(" · "),
      tone: "neutral",
      millis: e.millis,
      origin: e.origin,
    }),
  })
