import { Boolean as Bool } from "effect"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import type { CollapsedTrace } from "../Trace"
import { spanPosition, timeLabel, type timelineTiming } from "../TimelineTiming"

/** These are landmarks on the same axis, not durations to add together. */
export const milestones = (ui: TemplateUI, timing: ReturnType<typeof timelineTiming>) =>
  ui.when(timing.milestones.length > 0, () =>
    ui.el(
      "div",
      { class: "timeline-milestones" },
      ...timing.milestones.map((point) =>
        ui.el("span", { class: `milestone ${point.kind}` }, `${point.label} +${timeLabel(point.atMs)}`),
      ),
      ui.when(timing.afterCommitMs > 0, () =>
        ui.el(
          "span",
          {
            class: "after-commit",
            title: "Union of measured intervals after logical commit, excluding time between samples.",
          },
          `Measured after commit · ${timeLabel(timing.afterCommitMs)}`,
        ),
      ),
    ),
  )

/** List all gaps under the track, including intervals too narrow to see at
 * the shared scale. They come from the complete trace even while filtering. */
export const gapSummary = (ui: TemplateUI, gaps: CollapsedTrace["gaps"], scaleMs: number): Child<never, never> =>
  ui.when(gaps.length > 0, () => {
    const total = gaps.reduce((sum, gap) => sum + gap.durationMs, 0)
    const count = Bool.match(gaps.length === 1, {
      onTrue: () => "1 interval",
      onFalse: () => `${gaps.length} intervals`,
    })
    const intervals = gaps.map(({ startMs, durationMs }) => ({
      ...spanPosition(startMs, durationMs, scaleMs),
      label: `+${timeLabel(startMs)}–${timeLabel(startMs + durationMs)} · ${timeLabel(durationMs)}`,
    }))
    return ui.el(
      "details",
      {
        class: "gap-summary",
        title:
          "Time without a measured span during navigation or initial adoption. Calculated before filters. The trace does not identify the cause.",
      },
      ui.el(
        "summary",
        { class: "ruler-row" },
        ui.el("span", { class: "gap-label" }, `Unattributed · ${count}`),
        ui.el(
          "span",
          { class: "gap-track" },
          ...intervals.map(({ left, width, label }) =>
            ui.el("span", { class: "gap-segment", style: `left:${left}%;width:${width}%`, title: label }),
          ),
        ),
        ui.el("span", { class: "gap-total" }, timeLabel(total)),
      ),
      ui.el("div", { class: "gap-list" }, ...intervals.map(({ label }) => ui.el("span", {}, label))),
    )
  })
