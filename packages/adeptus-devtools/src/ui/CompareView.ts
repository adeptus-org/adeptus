import { Boolean as Bool, Match, Option } from "effect"
import type { Journal } from "@adeptus/core"
import type { TemplateElement, TemplateUI } from "@adeptus/core/renderer/template"
import { collapseSpans, type TraceSpan } from "../Trace"
import { renderStats } from "../RenderStats"
import { percentage, timeLabel, timelineTiming } from "../TimelineTiming"

export interface CompareGroupInput {
  readonly id: string
  readonly verb: string
  readonly href: string
  readonly rawEvents: ReadonlyArray<Journal.RouterEvent>
}

const statsOf = (events: ReadonlyArray<Journal.RouterEvent>) => {
  const { spans, gaps } = collapseSpans(events)
  const { elapsed, afterCommitMs } = timelineTiming(events)
  const resources = events.filter((e) => e._tag === "ResourceReadRecorded")
  return {
    elapsed,
    afterCommitMs,
    spans,
    ...renderStats(events),
    loads: events.filter((e) => e._tag === "LoaderEnded").length,
    network: resources.filter((e) => e.source === "network").length,
    reads: resources.length,
    hits: events.filter((e) => e._tag === "CacheHit").length,
    gaps: gaps.reduce((total, gap) => total + gap.durationMs, 0),
  }
}

const operation = Match.fn((span: TraceSpan) => span.raw[0]).pipe(
  Match.tag("RenderPhaseRecorded", (event) => event.plan ?? event.phase),
  Match.tag("ResourceReadRecorded", (event) => event.route),
  Match.tag("RouterPhaseRecorded", (event) => event.label ?? event.phase),
  Match.orElse((_, span) => span.kind),
)

/** Pair like operations by occurrence. A loader, an adoption and subsequent
 * updates can all share the route label. */
const indexed = (spans: ReadonlyArray<TraceSpan>) => {
  const counts = new Map<string, number>()
  const index = new Map<string, { label: string; span: TraceSpan }>()
  for (const span of spans) {
    const event = span.raw[0]
    const detail = operation(span)
    const key = JSON.stringify([span.origin ?? "client", event?._tag, detail, span.label])
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    const occurrence = Bool.match(count > 1, { onTrue: () => ` #${count}`, onFalse: () => "" })
    index.set(`${key}:${count}`, { label: `${span.label} · ${detail}${occurrence}`, span })
  }
  return index
}

const delta = (from: number, to: number, unit = "") =>
  Match.value(Math.round((to - from) * 10) / 10).pipe(
    Match.when(0, () => "same"),
    Match.when(
      (diff) => diff > 0,
      (diff) => `+${diff}${unit}`,
    ),
    Match.orElse((diff) => `${diff}${unit}`),
  )

const metric = (title: string, from: number | undefined, to: number | undefined, unit: "" | "ms" = "") => {
  const format = Bool.match(unit === "ms", { onTrue: () => timeLabel, onFalse: () => String })
  const a = Option.fromUndefinedOr(from)
  const b = Option.fromUndefinedOr(to)
  const show = (n: Option.Option<number>) => Option.match(n, { onNone: () => "—", onSome: format })
  return {
    title,
    from: show(a),
    to: show(b),
    delta: Option.match(Option.all([a, b]), { onNone: () => "—", onSome: ([x, y]) => delta(x, y, unit) }),
  }
}

const durationChange = Match.type<[TraceSpan | undefined, TraceSpan | undefined]>().pipe(
  Match.when([Match.defined, Match.defined], ([a, b]) => delta(a.durationMs, b.durationMs, "ms")),
  Match.when([undefined], () => "new"),
  Match.orElse(() => "absent"),
)

/**
 * Side-by-side Compare A vs B panel (Screen 19): lines up spans from two navigations
 * picked in the filmstrip (`Cmd+click`) and highlights what disappeared, turned into a
 * cache hit, or sped up.
 */
export const compareView = (
  ui: TemplateUI,
  groupA: CompareGroupInput,
  groupB: CompareGroupInput,
  onClose: () => void,
): TemplateElement<never, never> => {
  const a = statsOf(groupA.rawEvents)
  const b = statsOf(groupB.rawEvents)
  const maxMs = [...a.spans, ...b.spans].reduce((max, span) => Math.max(max, span.durationMs), 0)
  const cards = [
    metric("Until completion", a.elapsed, b.elapsed, "ms"),
    metric("Measured after commit", a.afterCommitMs, b.afterCommitMs, "ms"),
    metric("Unattributed", a.gaps, b.gaps, "ms"),
    metric("Loaders", a.loads, b.loads),
    metric("Cache hits", a.hits, b.hits),
    metric("Resource reads", a.reads, b.reads),
    metric("Network resources", a.network, b.network),
    metric("Outlet draws", a.draws, b.draws),
    metric("Elements visited", a.patches, b.patches),
    metric("Mutation records", a.mutations, b.mutations),
    metric("Listener changes", a.listenerChanges, b.listenerChanges),
    metric("Ref changes", a.refChanges, b.refChanges),
  ]

  const left = indexed(a.spans)
  const right = indexed(b.spans)
  const rows = Array.from(new Set([...left.keys(), ...right.keys()]), (key) => {
    const sa = left.get(key)?.span
    const sb = right.get(key)?.span
    const label = left.get(key)?.label ?? right.get(key)?.label ?? ""
    return { label, sa, sb, change: durationChange([sa, sb]) }
  })
  const bar = (side: string, span?: TraceSpan) =>
    ui.el(
      "div",
      { class: "cmp-bar-cell" },
      ui.el("span", {
        class: `cmp-bar ${side}`,
        style: `width:${percentage(span?.durationMs ?? 0, maxMs)}%`,
      }),
      ui.el("span", { class: "cmp-ms" }, span?.barLabel ?? "—"),
    )

  return ui.el(
    "div",
    { class: "cmp-wrap" },
    ui.el(
      "div",
      { class: "cmp-head" },
      ui.el("span", { class: "cmp-badge a" }, "A"),
      ui.el("span", { class: "cmp-href" }, `${groupA.verb} ${groupA.href}`),
      ui.el("span", { class: "cmp-vs" }, "vs"),
      ui.el("span", { class: "cmp-badge b" }, "B"),
      ui.el("span", { class: "cmp-href" }, `${groupB.verb} ${groupB.href}`),
      ui.el(
        "button",
        { class: "btn-ghost", type: "button", style: "margin-left:auto", on: { click: onClose } },
        "Exit compare",
      ),
    ),
    ui.el(
      "div",
      { class: "cmp-cards" },
      ...cards.map((c) =>
        ui.el(
          "div",
          { class: "cmp-card" },
          ui.el("div", { class: "cmp-card-title" }, c.title),
          ui.el(
            "div",
            { class: "cmp-card-vals" },
            ui.el("span", { class: "cmp-val-a" }, c.from),
            ui.el("span", { class: "cmp-arrow" }, "→"),
            ui.el("span", { class: "cmp-val-b" }, c.to),
          ),
          ui.el("div", { class: "cmp-delta muted" }, c.delta),
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "cmp-table" },
      ui.el(
        "div",
        { class: "cmp-row head" },
        ui.el("span", {}, "SPAN"),
        ui.el("span", { style: "color:var(--cmp-a)" }, `A · ${groupA.href}`),
        ui.el("span", { style: "color:var(--cmp-b)" }, `B · ${groupB.href}`),
        ui.el("span", { style: "text-align:right" }, "CHANGE"),
      ),
      ...rows.map((r) =>
        ui.el(
          "div",
          { class: "cmp-row" },
          ui.el("span", { class: "cmp-span-name", title: r.label }, r.label),
          bar("a", r.sa),
          bar("b", r.sb),
          ui.el("span", { class: "cmp-change muted" }, r.change),
        ),
      ),
    ),
  )
}
