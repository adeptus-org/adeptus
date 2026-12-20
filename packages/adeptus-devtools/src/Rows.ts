/**
 * The timeline's rows: how each journal event reads in the panel, in one line.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Boolean as Bool, Match, Option } from "effect"
import type { Journal } from "@adeptus/core"
import { serverMillis } from "./TraceLabels"
import {
  actionTone,
  drawDetails,
  guardTone,
  httpDetails,
  loadTone,
  navigationTone,
  optimisticTone,
  phaseTitle,
  querySource,
  resourceDetails,
  resourceKind,
  resourceTone,
  screenTitle,
  streamDetails,
  transportDetails,
  Kind,
  Tone,
} from "./TraceDetails"

type RouterEvent = Journal.RouterEvent

export { drawDetails, Kind, Tone }

/**
 * How the panel shows an event: one line, by kind, with what it says in a few words.
 * No DOM here: what a row reads is decided apart from where it is drawn.
 *
 * @since 0.1.0
 * @category DevTools
 */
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
  readonly origin?: RouterEvent["origin"]
}

/**
 * What started an ongoing thing, by its event, so its end can say how long it took.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface Starts {
  readonly navigation: (id: number) => number | undefined
  readonly action?: ((run: number) => number | undefined) | undefined
}

const elapsed = (start: number | undefined, end: number) =>
  Option.getOrUndefined(Option.map(Option.fromUndefinedOr(start), (at) => Math.max(0, Math.round(end - at))))

const scopeTitle = { opened: "route scope acquired", reused: "layout scope kept", closed: "route scope closed" }

/**
 * The row of one journal event. The end of a navigation or an action run says how long
 * it took, from the start `starts` gives for it.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const rowOf = (event: RouterEvent, starts: Starts): Row =>
  Match.valueTags(event, {
    NavigationStarted: (e): Row => ({
      kind: "navigation",
      tag: "nav",
      title: e.href,
      badge: e.kind,
      detail: `#${e.navigation}`,
      tone: "neutral",
      origin: e.origin,
    }),
    ScreenIdentityRecorded: (e): Row => ({
      kind: "navigation",
      tag: "screen",
      title: screenTitle(e),
      badge: e.reason,
      detail: e.nextRoute ?? e.previousRoute ?? "",
      tone: "neutral",
      origin: e.origin,
    }),
    NavigationEnded: (e): Row => {
      const millis = elapsed(starts.navigation(e.navigation), e.at)
      const took = Option.match(Option.fromUndefinedOr(millis), { onNone: () => "", onSome: (ms) => ` · ${ms}ms` })
      return {
        kind: "navigation",
        tag: "nav",
        title: Option.match(Option.fromUndefinedOr(e.screen), {
          onNone: () => "navigation",
          onSome: (screen) => `→ ${screen}`,
        }),
        badge: e.outcome,
        detail: `#${e.navigation}${took}`,
        tone: navigationTone(e.outcome),
        millis,
        origin: e.origin,
      }
    },
    LoaderStarted: (e): Row => ({
      kind: "load",
      tag: "load",
      title: e.route,
      badge: "loading",
      detail: e.key,
      tone: "neutral",
      origin: e.origin,
    }),
    LoaderEnded: (e): Row => ({
      kind: "load",
      tag: "load",
      title: e.route,
      badge: Bool.match(e.outcome === "success", { onTrue: () => "ok", onFalse: () => e.outcome }),
      detail: [
        e.key,
        `${Math.round(e.millis)}ms`,
        ...Option.toArray(Option.fromUndefinedOr(e.fetchStatus)).map((code) => `Fetch ${code}`),
        ...Option.toArray(Option.fromUndefinedOr(e.simulatedMillis)).map((ms) => `${ms}ms simulated`),
      ].join(" · "),
      tone: loadTone[e.outcome],
      millis: Math.max(0, Math.round(e.millis)),
      origin: e.origin,
    }),
    ActionRun: (e): Row => {
      const millis = Bool.match(e.status === "pending", {
        onTrue: () => undefined,
        onFalse: () => elapsed(starts.action?.(e.run), e.at),
      })
      return {
        kind: "action",
        tag: "action",
        title: e.intent,
        badge: e.status,
        detail: [e.server && `Server ${serverMillis(e.server.totalMs)}`, `run ${e.run}`, e.route]
          .filter(Boolean)
          .join(" · "),
        tone: actionTone[e.status],
        millis,
        origin: e.origin,
      }
    },
    KeysExpired: (e): Row => ({
      kind: "cache",
      tag: "stale",
      title: e.keys.join(", "),
      badge: "invalidated",
      detail: e.cause,
      tone: "neutral",
      origin: e.origin,
    }),
    LoadJoined: (e): Row => ({
      kind: "cache",
      tag: "join",
      title: e.route,
      detail: e.key,
      badge: "in flight",
      tone: "neutral",
      origin: e.origin,
    }),
    CacheHit: (e): Row => ({
      kind: "cache",
      tag: "hit",
      title: e.route,
      detail: e.key,
      ...Bool.match(e.stale, {
        onTrue: (): Pick<Row, "badge" | "tone"> => ({ badge: "stale hit", tone: "muted" }),
        onFalse: (): Pick<Row, "badge" | "tone"> => ({ badge: "cache hit", tone: "good" }),
      }),
      origin: e.origin,
    }),
    GuardEvaluated: (e): Row => ({
      kind: "guard",
      tag: "guard",
      title: Option.match(Option.fromUndefinedOr(e.target), {
        onNone: () => e.route,
        onSome: (target) => `${e.route} → ${target}`,
      }),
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
        onTrue: (): Pick<Row, "title" | "badge" | "tone"> => ({
          title: `adopted (${e.entries} entries)`,
          badge: "adopted",
          tone: "good",
        }),
        onFalse: (): Pick<Row, "title" | "badge" | "tone"> => ({
          title: `rejected · ${e.reason}`,
          badge: "rejected",
          tone: "bad",
        }),
      }),
      detail: `${e.href} · render ${e.render}${Bool.match(e.pending > 0, { onTrue: () => ` · ${e.pending} pending`, onFalse: () => "" })}`,
      origin: e.origin,
    }),
    ScopeChanged: (e): Row => {
      const base = scopeTitle[e.action]
      const svc = Bool.match(Boolean(e.services?.length), {
        onTrue: () => ` · provides ${e.services?.join(", ")}`,
        onFalse: () => "",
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
    LateEntrySettled: (e): Row => {
      const { tone, details } = streamDetails(e)
      return {
        kind: "hydration",
        tag: "stream",
        title: e.query,
        badge: e.outcome,
        detail: [...details, e.key].join(" · "),
        tone,
        millis: e.millis,
        origin: e.origin,
      }
    },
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
      kind: "router",
      tag: "router",
      title: phaseTitle[e.phase],
      badge: e.label,
      detail: [
        e.phase,
        Option.match(Option.fromUndefinedOr(e.fiberId), { onNone: () => "", onSome: (id) => `fiber #${id}` }),
      ]
        .filter(Boolean)
        .join(" · "),
      tone: "neutral",
      millis: e.millis,
      origin: e.origin,
    }),
    HttpReadRecorded: (e): Row => {
      const { title, origin, body, tone } = httpDetails(e)
      return {
        kind: "cache",
        tag: "http",
        title,
        badge: origin,
        tone,
        origin: e.origin,
        detail: [e.route, e.cacheLayer, body].join(" · "),
      }
    },
    TransportRecorded: (e): Row => {
      const { title, tone, details, millis } = transportDetails(e)
      return {
        kind: "transport",
        tag: "live",
        title,
        badge: e.phase,
        detail: details.join(" · "),
        tone,
        millis,
        origin: e.origin,
      }
    },
    ResourceReadRecorded: (e): Row => ({
      kind: resourceKind(e),
      tag: "resource",
      title: e.resource,
      badge: querySource(e.source),
      detail: [e.route, e.query, ...resourceDetails(e)].join(" · "),
      tone: resourceTone[e.outcome],
      millis: e.millis,
      origin: e.origin,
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
