import { Boolean as Bool } from "effect"
import { Inspector } from "effect-router"
import type { Journal } from "effect-router"
import type { TemplateElement, TemplateUI } from "effect-router/renderer/template"

export interface CompareGroupInput {
  readonly id: string
  readonly verb: string
  readonly href: string
  readonly rawEvents: ReadonlyArray<Journal.RouterEvent>
}

interface CompareStats {
  readonly totalMs: number
  readonly loads: number
  readonly hits: number
  readonly domPatches: number
  readonly streams: number
  readonly spans: ReadonlyArray<Inspector.TraceSpan>
}

const statsOf = (rawEvents: ReadonlyArray<Journal.RouterEvent>): CompareStats => {
  const collapsed = Inspector.collapseSpans(rawEvents)
  const loads = rawEvents.filter((e) => e._tag === "LoaderEnded").length
  const hits = rawEvents.filter((e) => e._tag === "CacheHit").length
  const domPatches = rawEvents.filter((e) => e._tag === "RenderPhaseRecorded" && e.phase === "dom-patch").length
  const streams = rawEvents.filter((e) => e._tag === "LateEntrySettled").length
  return { totalMs: collapsed.totalMs, loads, hits, domPatches, streams, spans: collapsed.spans }
}

const formatDelta = (delta: number, suffix = ""): { readonly text: string; readonly tone: "good" | "bad" | "muted" } => {
  if (delta === 0) return { text: "0" + suffix, tone: "muted" }
  return delta < 0
    ? { text: `${delta}${suffix}`, tone: "good" }
    : { text: `+${delta}${suffix}`, tone: "bad" }
}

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
  const maxMs = Math.max(a.totalMs, b.totalMs, 10)

  const cards = [
    { title: "Critical path", from: Inspector.formatMs(a.totalMs), to: Inspector.formatMs(b.totalMs), delta: formatDelta(Math.round(b.totalMs - a.totalMs), "ms") },
    { title: "Network loads", from: String(a.loads), to: String(b.loads), delta: formatDelta(b.loads - a.loads) },
    { title: "Cache hits", from: String(a.hits), to: String(b.hits), delta: { text: `${b.hits - a.hits >= 0 ? "+" : ""}${b.hits - a.hits}`, tone: b.hits > a.hits ? ("good" as const) : ("muted" as const) } },
    { title: "DOM patches", from: String(a.domPatches), to: String(b.domPatches), delta: formatDelta(b.domPatches - a.domPatches) },
    { title: "Streams", from: String(a.streams), to: String(b.streams), delta: { text: `${b.streams - a.streams >= 0 ? "+" : ""}${b.streams - a.streams}`, tone: "muted" as const } },
  ]

  const allLabels = Array.from(new Set([...a.spans.map((s) => s.label), ...b.spans.map((s) => s.label)]))
  const rows = allLabels.map((label) => {
    const sa = a.spans.find((s) => s.label === label)
    const sb = b.spans.find((s) => s.label === label)
    const change = (() => {
      if (sa && !sb) return { text: "gone", cls: "good" }
      if (!sa && sb) return { text: "new", cls: "muted" }
      if (sa && sb) {
        if (sa.shape === "bar" && sb.shape === "diamond" && sb.kind === "cache") return { text: "hit", cls: "good" }
        const diff = Math.round(sb.durationMs - sa.durationMs)
        if (diff === 0) return { text: "same", cls: "muted" }
        return diff < 0 ? { text: `${diff}ms`, cls: "good" } : { text: `+${diff}ms`, cls: "bad" }
      }
      return { text: "—", cls: "muted" }
    })()
    return { label, sa, sb, change }
  })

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
          ui.el("div", { class: `cmp-delta ${c.delta.tone}` }, c.delta.text),
        )),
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
          ui.el("span", { class: "cmp-span-name" }, r.label),
          ui.el(
            "div",
            { class: "cmp-bar-cell" },
            Bool.match(r.sa !== undefined, {
              onFalse: () => ui.el("span", { class: "cmp-none" }, "—"),
              onTrue: () =>
                ui.fragment(
                  ui.el("span", {
                    class: "cmp-bar a",
                    style: `width:${Math.max(6, Math.min(82, (r.sa!.durationMs / maxMs) * 100))}%`,
                  }),
                  ui.el("span", { class: "cmp-ms" }, r.sa!.barLabel),
                ),
            }),
          ),
          ui.el(
            "div",
            { class: "cmp-bar-cell" },
            Bool.match(r.sb !== undefined, {
              onFalse: () => ui.el("span", { class: "cmp-none" }, "—"),
              onTrue: () =>
                ui.fragment(
                  ui.el("span", {
                    class: "cmp-bar b",
                    style: `width:${Math.max(6, Math.min(82, (r.sb!.durationMs / maxMs) * 100))}%`,
                  }),
                  ui.el("span", { class: "cmp-ms" }, r.sb!.barLabel),
                ),
            }),
          ),
          ui.el("span", { class: `cmp-change ${r.change.cls}` }, r.change.text),
        )),
    ),
  )
}
