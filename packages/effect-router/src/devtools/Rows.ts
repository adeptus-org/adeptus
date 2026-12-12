import { Match } from "effect"
import type { RouterEvent } from "../core/journal/Event"

/**
 * How the panel shows an event: one line, by kind, with what it says in a few words.
 * No DOM here: what a row reads is decided apart from where it is drawn.
 */
export type Kind = "navigation" | "load" | "action" | "cache" | "guard" | "optimistic" | "hydration" | "scope" | "dom"
export type Tone = "neutral" | "good" | "bad" | "muted"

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

export const rowOf = (event: RouterEvent, starts: Starts): Row =>
  Match.valueTags(event, {
    NavigationStarted: (e): Row => ({ kind: "navigation", tag: "nav", title: e.href, badge: e.kind, detail: `#${e.navigation}`, tone: "neutral", origin: e.origin }),
    NavigationEnded: (e): Row => {
      const started = starts.navigation(e.navigation)
      const millis = started === undefined ? undefined : Math.max(0, Math.round(e.at - started))
      const took = millis === undefined ? "" : ` · ${millis}ms`
      return {
        kind: "navigation",
        tag: "nav",
        title: e.screen === undefined ? "navigation" : `→ ${e.screen}`,
        badge: e.outcome,
        detail: `#${e.navigation}${took}`,
        tone: e.outcome === "committed" ? "good" : e.outcome === "failed" ? "bad" : "muted",
        millis,
        origin: e.origin,
      }
    },
    LoaderStarted: (e): Row => ({ kind: "load", tag: "load", title: e.route, badge: "loading", detail: e.key, tone: "neutral", origin: e.origin }),
    LoaderEnded: (e): Row => ({
      kind: "load",
      tag: "load",
      title: e.route,
      badge: e.outcome === "success" ? "ok" : e.outcome,
      detail: `${e.key} · ${Math.round(e.millis)}ms`,
      tone: e.outcome === "success" ? "good" : e.outcome === "failure" ? "bad" : "muted",
      millis: Math.max(0, Math.round(e.millis)),
      origin: e.origin,
    }),
    ActionRun: (e): Row => {
      const started = e.status === "pending" ? undefined : starts.action?.(e.run)
      const millis = started === undefined ? undefined : Math.max(0, Math.round(e.at - started))
      return {
        kind: "action",
        tag: "action",
        title: e.intent,
        badge: e.status,
        detail: `run ${e.run} · ${e.route}`,
        tone: e.status === "done" ? "good" : e.status === "error" ? "bad" : e.status === "forgotten" ? "muted" : "neutral",
        millis,
        origin: e.origin,
      }
    },
    KeysExpired: (e): Row => ({ kind: "cache", tag: "stale", title: e.keys.join(", "), badge: "invalidated", detail: e.cause, tone: "neutral", origin: e.origin }),
    CacheHit: (e): Row => ({
      kind: "cache",
      tag: "hit",
      title: e.route,
      badge: e.stale ? "stale hit" : "cache hit",
      detail: e.key,
      tone: e.stale ? "muted" : "good",
      origin: e.origin,
    }),
    GuardEvaluated: (e): Row => ({
      kind: "guard",
      tag: "guard",
      title: e.target === undefined ? e.route : `${e.route} → ${e.target}`,
      badge: e.outcome,
      detail: e.href,
      tone: e.outcome === "allow" || e.outcome === "reused" ? "good" : e.outcome === "refuse" ? "bad" : "neutral",
      origin: e.origin,
    }),
    OptimisticUpdated: (e): Row => ({
      kind: "optimistic",
      tag: "opt",
      title: e.key,
      badge: e.phase,
      detail: `run ${e.run} · depth ${e.depth} · epoch ${e.epoch}`,
      tone: e.phase === "keep" ? "good" : e.phase === "takeBack" || e.phase === "failed" ? "bad" : e.phase === "replaced" ? "muted" : "neutral",
      origin: e.origin,
    }),
    HydrationDecided: (e): Row => ({
      kind: "hydration",
      tag: "ssr",
      title: e.adopted ? `adopted (${e.entries} entries)` : `rejected · ${e.reason}`,
      badge: e.adopted ? "adopted" : "rejected",
      detail: `${e.href} · render ${e.render}${e.pending > 0 ? ` · ${e.pending} pending` : ""}`,
      tone: e.adopted ? "good" : "bad",
      origin: e.origin,
    }),
    ScopeChanged: (e): Row => {
      const base = e.action === "opened" ? "route scope acquired" : e.action === "reused" ? "layout scope kept" : "route scope closed"
      const svc = e.services && e.services.length > 0 ? ` · provides ${e.services.join(", ")}` : ""
      return {
        kind: "scope",
        tag: "scope",
        title: e.route,
        badge: e.action,
        detail: `${base}${svc}`,
        tone: e.action === "opened" ? "good" : "muted",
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
      tone: e.outcome === "arrived" ? "good" : e.outcome === "expired" ? "muted" : "bad",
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
    RenderPhaseRecorded: (e): Row => ({
      kind: "dom",
      tag: e.phase,
      title: e.label,
      badge: e.phase,
      detail: `${e.millis}ms`,
      tone: "neutral",
      millis: e.millis,
      origin: e.origin,
    }),
  })
