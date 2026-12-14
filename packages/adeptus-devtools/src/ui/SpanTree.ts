import { Boolean as Bool, type Effect, Match, Option } from "effect"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import type { TraceSpan } from "../Trace"
import { streamDetails } from "../TraceDetails"
import { measurementScope } from "../Measurements"
import type { DevtoolsStoreShape } from "../Store"
import type { TimelineEntry, TimelineShape } from "../Timeline"
import { spanPosition, timeLabel, type timelineTiming, type RulerTick } from "../TimelineTiming"
import type { TraceBranch, TraceRow } from "../TraceBranches"
import { inlineEventDetail } from "./ElementInspector"
import { svgIcon } from "./Icons"
import { selectTimelineEntry } from "./TimelineNotices"
import { timelineTrack } from "./TimelineTrack"
import { colorOf, spanColorOf } from "./TraceColors"

type Selection = {
  readonly store: DevtoolsStoreShape
  readonly timeline: TimelineShape
  readonly entries: ReadonlyArray<TimelineEntry>
  readonly chain: ReadonlySet<TimelineEntry["raw"]>
  readonly selectedEntry: TimelineEntry | undefined
  readonly travelling: number | undefined
}

const rowClass = (base: string, entry: TimelineEntry, state: Selection, bottleneck = false) => {
  const { selectedEntry, travelling } = state
  return [
    base,
    selectedEntry?.raw === entry.raw && "selected",
    state.chain.size > 1 && state.chain.has(entry.raw) && "linked",
    bottleneck && "bottleneck",
    travelling !== undefined && entry.journalSeq === travelling && "here",
    travelling !== undefined && entry.journalSeq !== undefined && entry.journalSeq > travelling && "future",
  ]
    .filter(Boolean)
    .join(" ")
}

const subtitle = Match.fn((span: TraceSpan) => span.raw[0]).pipe(
  Match.tag("RenderPhaseRecorded", (e) => e.plan ?? e.phase),
  Match.tag("RouterPhaseRecorded", (e) => e.label),
  Match.tag("ResourceReadRecorded", (_, span) =>
    span.chips
      .slice(1, -1)
      .map((c) => c.text)
      .join(" · "),
  ),
  Match.tag("ScopeChanged", (e) => `scope ${e.action}`),
  Match.tag("GuardEvaluated", (e) => `guard ${e.outcome}`),
  Match.tag("LateEntrySettled", (e) => [`stream ${e.outcome}`, ...streamDetails(e).details].join(" · ")),
  Match.tag("HydrationDecided", (e) => e.reason),
  Match.tag("CacheHit", (e, span) =>
    Bool.match(e.stale, {
      onTrue: () => "stale hit",
      onFalse: () => span.chips[0]?.text,
    }),
  ),
  Match.orElse((_, span) => span.chips.map((c) => c.text).join(" · ")),
)

type TreeState = Selection & {
  readonly scale: number
  readonly ticks: ReadonlyArray<RulerTick>
  readonly points: ReturnType<typeof timelineTiming>["milestones"]
}

const leaf = (ui: TemplateUI, state: TreeState, { span, entry }: TraceRow, nested: boolean) => {
  const color = spanColorOf(span)
  const description = Option.getOrUndefined(Option.map(Option.fromUndefinedOr(span.raw[0]), measurementScope))
  const title = [span.label, ...span.chips.map((c) => c.text), entry.row.detail, description].filter(Boolean).join("\n")
  return ui.fragment(
    ui.el(
      "button",
      {
        type: "button",
        class: rowClass("span-row", entry, state, span.isBottleneck),
        title,
        style: `--row-color:${color}`,
        "data-tone": span.tone,
        "aria-pressed": String(entry.raw === state.selectedEntry?.raw),
        on: { click: () => selectTimelineEntry(state.store, state.timeline, entry) },
      },
      ui.el(
        "span",
        {
          class: Bool.match(nested || span.indented, {
            onTrue: () => "span-label nested",
            onFalse: () => "span-label",
          }),
        },
        ui.el("span", { class: "span-dot", style: `background:${color}` }),
        ui.when(span.origin === "server", () => ui.el("span", { class: "ev-ssr" }, "SSR")),
        ui.el("span", { class: "span-name" }, span.label),
        ui.option(Option.fromUndefinedOr(subtitle(span)), (text) => ui.el("span", { class: "span-meta" }, text)),
      ),
      timelineTrack(ui, span, state.scale, state.ticks, state.points, color),
    ),
    ui.when(state.store.mode === "docked" && entry.raw === state.selectedEntry?.raw, () =>
      inlineEventDetail(ui, state.store, state.timeline, entry, state.entries),
    ),
  )
}

/** Project each measured interval independently. A single bar from the first
 * start to the last end would count both wait time and unattributed gaps. */
const summaryTrack = (ui: TemplateUI, branch: TraceBranch, scale: number) => {
  const end = branch.rows.reduce((at, { span }) => Math.max(at, span.startMs + span.durationMs), 0)
  return ui.fragment(
    ui.el(
      "span",
      { class: "branch-track", "aria-hidden": "true" },
      ...branch.rows.map(({ span }) => {
        const { left, width } = spanPosition(span.startMs, span.durationMs, scale)
        return ui.el("span", {
          class: "branch-mark",
          "data-instant": String(span.durationMs === 0),
          style: `left:${left}%;width:${width}%;background:${spanColorOf(span)}`,
        })
      }),
    ),
    ui.el(
      "span",
      { class: "span-time", title: "Last visible end relative to the start of this trace" },
      `+${timeLabel(end)}`,
    ),
  )
}

export const spanBranch = (
  ui: TemplateUI,
  state: TreeState,
  branch: TraceBranch,
  closed: boolean,
  toggle: () => Effect.Effect<void>,
): Child =>
  Bool.match(branch.hasHeader, {
    onFalse: () => leaf(ui, state, branch.rows[0], false),
    onTrue: () =>
      ui.el(
        "div",
        { class: "span-branch", role: "group", "aria-label": branch.label },
        ui.el(
          "button",
          {
            class: "branch-row",
            "data-linked": String(state.chain.size > 1 && branch.rows.some(row => state.chain.has(row.entry.raw))),
            type: "button",
            "aria-expanded": String(!closed),
            on: { click: toggle },
          },
          ui.el(
            "span",
            { class: "branch-label" },
            svgIcon(ui, "forward", 14),
            ui.el("span", { class: "branch-name" }, branch.label),
            ui.el("span", { class: "branch-count" }, String(branch.rows.length)),
            ui.when(
              branch.rows.some(({ span }) => span.tone === "bad"),
              () => ui.el("span", { class: "branch-error" }, "Failed"),
            ),
          ),
          summaryTrack(ui, branch, state.scale),
        ),
        ui.when(!closed, () =>
          ui.el("div", { class: "branch-children" }, ...branch.rows.map((row) => leaf(ui, state, row, true))),
        ),
      ),
  })

export const eventRow = (ui: TemplateUI, state: Selection, entry: TimelineEntry): Child =>
  ui.fragment(
    ui.el(
      "button",
      {
        type: "button",
        class: rowClass("ev-row", entry, state),
        title: [entry.row.title, entry.row.badge, entry.row.detail].filter(Boolean).join(" · "),
        "aria-pressed": String(entry.raw === state.selectedEntry?.raw),
        on: { click: () => selectTimelineEntry(state.store, state.timeline, entry) },
      },
      ui.el("span", { class: "ev-seq" }, entry.seq),
      ui.el(
        "span",
        { class: "ev-label" },
        ui.el("span", { class: "ev-stripe", style: `background:${colorOf(entry.row.kind)}` }),
        ui.el("span", { class: "ev-main" }, entry.row.title),
        ui.option(Option.fromUndefinedOr(entry.row.badge), (text) => ui.el("span", { class: "span-chip" }, text)),
        ui.el("span", { class: "ev-sub" }, entry.row.detail),
      ),
      ui.el("span", { class: "ev-gantt" }),
      ui.el(
        "span",
        { class: "ev-dur" },
        ui.option(Option.fromUndefinedOr(entry.row.millis), (ms) => timeLabel(ms)),
      ),
    ),
    ui.when(state.store.mode === "docked" && entry.raw === state.selectedEntry?.raw, () =>
      inlineEventDetail(ui, state.store, state.timeline, entry, state.entries),
    ),
  )
