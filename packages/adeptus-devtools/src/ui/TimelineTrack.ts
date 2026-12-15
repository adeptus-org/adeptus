import { Boolean as Bool } from "effect"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import type { TraceSpan } from "../Trace"
import { formatMs } from "../TraceLabels"
import { percentage, spanPosition, type timelineTiming, type RulerTick } from "../TimelineTiming"

const durationBar = (ui: TemplateUI, span: TraceSpan, left: number, width: number, color: string) => {
  const end = span.raw.find((event) => event._tag === "LoaderEnded")
  const delay = end?.simulatedMillis ?? 0
  const simulated = percentage(delay, span.durationMs)
  const { className, background } = Bool.match(span.kind === "optimistic", {
    onTrue: () => ({ className: "span-bar opt-bar", background: "" }),
    onFalse: () => ({ className: "span-bar", background: `background:${color}` }),
  })
  return ui.el(
    "span",
    {
      class: className,
      style: `left:${left}%;width:${width}%;${background}`,
    },
    ui.when(simulated > 0, () =>
      ui.el("span", {
        class: "span-bar-sim",
        style: `width:${simulated}%`,
        title: [
          `+${delay}ms simulated delay`,
          ...(end?.simulatedWaits ?? []).map((wait) => `${wait.ruleId} · ${wait.kind} · ${formatMs(wait.millis)}`),
        ].join("\n"),
      }),
    ),
  )
}

/** Geometry is entirely time-based. Put the duration in a separate column so
 * even a subpixel interval can still be read without stretching the bar. */
export const timelineTrack = (
  ui: TemplateUI,
  span: TraceSpan,
  scaleMs: number,
  ticks: ReadonlyArray<RulerTick>,
  points: ReturnType<typeof timelineTiming>["milestones"],
  color: string,
): Child<never, never> => {
  const { left, width } = spanPosition(span.startMs, span.durationMs, scaleMs)
  return ui.fragment(
    ui.el(
      "span",
      { class: "span-track" },
      ...ticks.map((tick) => ui.el("span", { class: "grid-line", style: `left:${tick.pct}%` })),
      ...points.map(({ kind, atMs, label }) =>
        ui.el("span", {
          class: `milestone-line ${kind}`,
          style: `left:${percentage(atMs, scaleMs)}%`,
          title: label,
        }),
      ),
      Bool.match(span.durationMs > 0, {
        onTrue: () => durationBar(ui, span, left, width, color),
        onFalse: () => ui.el("span", { class: "span-diamond", style: `left:${left}%;background:${color}` }),
      }),
    ),
    ui.el(
      "span",
      { class: "span-time" },
      Bool.match(span.barLabel === "0", { onTrue: () => "0ms", onFalse: () => span.barLabel }),
    ),
  )
}
