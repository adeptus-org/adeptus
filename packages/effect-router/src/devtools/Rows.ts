import { Match } from "effect"
import type { RouterEvent } from "../core/journal/Event"

/**
 * How the panel shows an event: one line, by kind, with what it says in a few words.
 * No DOM here: what a row reads is decided apart from where it is drawn.
 */
export type Kind = "navigation" | "load" | "action" | "cache" | "dom"
export type Tone = "neutral" | "good" | "bad" | "muted"

export interface Row {
  readonly kind: Kind
  readonly tag: string
  readonly title: string
  readonly detail: string
  readonly tone: Tone
}

/** What started an ongoing thing, by its event, so its end can say how long it took. */
export interface Starts {
  readonly navigation: (id: number) => number | undefined
}

export const rowOf = (event: RouterEvent, starts: Starts): Row =>
  Match.valueTags(event, {
    NavigationStarted: (e): Row => ({ kind: "navigation", tag: "nav", title: e.href, detail: `#${e.navigation} ${e.kind}`, tone: "neutral" }),
    NavigationEnded: (e): Row => {
      const started = starts.navigation(e.navigation)
      const took = started === undefined ? "" : ` · ${Math.round(e.at - started)}ms`
      return {
        kind: "navigation",
        tag: "nav",
        title: `${e.outcome}${e.screen === undefined ? "" : ` → ${e.screen}`}`,
        detail: `#${e.navigation}${took}`,
        tone: e.outcome === "committed" ? "good" : e.outcome === "failed" ? "bad" : "muted",
      }
    },
    LoaderStarted: (e): Row => ({ kind: "load", tag: "load", title: e.route, detail: e.key, tone: "neutral" }),
    LoaderEnded: (e): Row => ({
      kind: "load",
      tag: "load",
      title: `${e.route} ${e.outcome}`,
      detail: `${e.key} · ${Math.round(e.millis)}ms`,
      tone: e.outcome === "success" ? "good" : e.outcome === "failure" ? "bad" : "muted",
    }),
    ActionRun: (e): Row => ({
      kind: "action",
      tag: "action",
      title: `${e.intent} ${e.status}`,
      detail: `run ${e.run} · ${e.route} · ${e.href}`,
      tone: e.status === "done" ? "good" : e.status === "error" ? "bad" : e.status === "forgotten" ? "muted" : "neutral",
    }),
    KeysExpired: (e): Row => ({ kind: "cache", tag: "stale", title: e.keys.join(", "), detail: e.cause, tone: "neutral" }),
  })
