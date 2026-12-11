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
}

export const rowOf = (event: RouterEvent, starts: Starts): Row =>
  Match.valueTags(event, {
    NavigationStarted: (e): Row => ({ kind: "navigation", tag: "nav", title: e.href, detail: `#${e.navigation} ${e.kind}`, tone: "neutral", origin: e.origin }),
    NavigationEnded: (e): Row => {
      const started = starts.navigation(e.navigation)
      const millis = started === undefined ? undefined : Math.max(0, Math.round(e.at - started))
      const took = millis === undefined ? "" : ` · ${millis}ms`
      return {
        kind: "navigation",
        tag: "nav",
        title: `${e.outcome}${e.screen === undefined ? "" : ` → ${e.screen}`}`,
        detail: `#${e.navigation}${took}`,
        tone: e.outcome === "committed" ? "good" : e.outcome === "failed" ? "bad" : "muted",
        millis,
        origin: e.origin,
      }
    },
    LoaderStarted: (e): Row => ({ kind: "load", tag: "load", title: e.route, detail: e.key, tone: "neutral", origin: e.origin }),
    LoaderEnded: (e): Row => ({
      kind: "load",
      tag: "load",
      title: `${e.route} ${e.outcome}`,
      detail: `${e.key} · ${Math.round(e.millis)}ms`,
      tone: e.outcome === "success" ? "good" : e.outcome === "failure" ? "bad" : "muted",
      millis: Math.max(0, Math.round(e.millis)),
      origin: e.origin,
    }),
    ActionRun: (e): Row => ({
      kind: "action",
      tag: "action",
      title: `${e.intent} ${e.status}`,
      detail: `run ${e.run} · ${e.route} · ${e.href}`,
      tone: e.status === "done" ? "good" : e.status === "error" ? "bad" : e.status === "forgotten" ? "muted" : "neutral",
      origin: e.origin,
    }),
    KeysExpired: (e): Row => ({ kind: "cache", tag: "stale", title: e.keys.join(", "), detail: e.cause, tone: "neutral", origin: e.origin }),
    CacheHit: (e): Row => ({
      kind: "cache",
      tag: "hit",
      title: `${e.route}${e.stale ? " (stale)" : ""}`,
      detail: e.key,
      tone: e.stale ? "muted" : "good",
      origin: e.origin,
    }),
    GuardEvaluated: (e): Row => ({
      kind: "guard",
      tag: "guard",
      title: `${e.route} ${e.outcome}${e.target === undefined ? "" : ` → ${e.target}`}`,
      detail: e.href,
      tone: e.outcome === "allow" || e.outcome === "reused" ? "good" : e.outcome === "refuse" ? "bad" : "neutral",
      origin: e.origin,
    }),
    OptimisticUpdated: (e): Row => ({
      kind: "optimistic",
      tag: "opt",
      title: `${e.phase} · ${e.key}`,
      detail: `run ${e.run} · depth ${e.depth} · epoch ${e.epoch}`,
      tone: e.phase === "keep" ? "good" : e.phase === "takeBack" || e.phase === "failed" ? "bad" : e.phase === "replaced" ? "muted" : "neutral",
      origin: e.origin,
    }),
    HydrationDecided: (e): Row => ({
      kind: "hydration",
      tag: "ssr",
      title: e.adopted ? `adopted (${e.entries} entries)` : `rejected · ${e.reason}`,
      detail: `${e.href} · render ${e.render}${e.pending > 0 ? ` · ${e.pending} pending` : ""}`,
      tone: e.adopted ? "good" : "bad",
      origin: e.origin,
    }),
    ScopeChanged: (e): Row => ({
      kind: "scope",
      tag: "scope",
      title: `${e.route} ${e.action}`,
      detail: e.action === "opened" ? "route scope acquired" : e.action === "reused" ? "layout scope kept" : "route scope closed",
      tone: e.action === "opened" ? "good" : "muted",
      origin: e.origin,
    }),
  })
