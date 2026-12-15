import { Array as Arr, Boolean as Bool, Match, Option, type Effect } from "effect"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import type { Attempt, Connection, ConnectionModel, TransportRecord } from "../Connections"
import { durationLabel, phases, sequenceLabel, timestamp } from "./ConnectionLabels"
import { svgIcon } from "./Icons"

type Select = (record: TransportRecord) => Effect.Effect<void>
const elapsed = (ms: number | undefined, suffix = "") =>
  Option.match(Option.fromUndefinedOr(ms), {
    onNone: () => "—",
    onSome: (n) => `${durationLabel(n)} ${suffix}`.trim(),
  })
const units = (count: number | undefined, label: string) =>
  Option.match(Option.fromUndefinedOr(count), {
    onSome: (n) => `${n} ${label}`,
    onNone: () => "—",
  })
const detail = (r: TransportRecord, a: Attempt) =>
  Match.value(r.phase).pipe(
    Match.when("connecting", () => "Initial attempt"),
    Match.when("reconnecting", () => elapsed(a.retryMs, "since close")),
    Match.when("open", () => elapsed(r.elapsedMs, "to open")),
    Match.when("closed", () =>
      Bool.match(a.openMs !== undefined, {
        onTrue: () => elapsed(a.openMs, "open"),
        onFalse: () => elapsed(r.elapsedMs, "elapsed"),
      }),
    ),
    Match.when("gap", () => units(r.missing, "missing")),
    Match.when("activity", () =>
      [
        units(r.messages, "received"),
        ...Option.toArray(Option.map(Option.fromUndefinedOr(r.replayed), (n) => `${n} replayed`)),
      ].join(" · "),
    ),
    Match.exhaustive,
  )

export const activityRows = (
  ui: TemplateUI,
  model: ConnectionModel,
  attempt: Attempt,
  records: ReadonlyArray<TransportRecord>,
  selected: TransportRecord | undefined,
  select: Select,
): Child =>
  ui.fragment(
    ui.el(
      "div",
      { class: "cx-activity cx-heading" },
      ...[
        "Phase",
        "Detail",
        "Sequence range",
        Bool.match(model.partial, { onTrue: () => "Time · UTC", onFalse: () => "Offset" }),
      ].map((text) => ui.el("span", {}, text)),
    ),
    ...records.map((r) => {
      const [icon, title] = phases[r.phase]
      const range = sequenceLabel(r)
      return ui.el(
        "button",
        {
          type: "button",
          key: r.key,
          class: "cx-row cx-activity",
          "data-phase": r.phase,
          "aria-pressed": String(r === selected),
          on: { click: () => select(r) },
        },
        ui.el("span", {}, svgIcon(ui, icon, 15), title),
        ui.el("span", {}, detail(r, attempt)),
        ui.el("span", { class: "mono" }, Bool.match(range === "—", { onTrue: () => "", onFalse: () => range })),
        ui.el("span", { class: "mono" }, timestamp(model, r.at)),
      )
    }),
  )

// Only combine consecutive windows when every sequence in both ranges has
// the same known outcome. A mixed window cannot identify individual replays.
const outcome = (r: TransportRecord) =>
  Match.value(r).pipe(
    Match.when({ phase: "gap" }, () => "Missing"),
    Match.when({ replayed: 0 }, () => "Not replayed"),
    Match.when(
      (r) => r.replayed !== undefined && r.replayed === r.messages,
      () => "Replayed",
    ),
    Match.orElse(() => "Received"),
  )
const sequenceRanges = (channel: Connection) => {
  const ranges: Array<{
    label: string
    count: number
    from: number
    to: number
    items: Arr.NonEmptyArray<TransportRecord>
  }> = []
  for (const r of channel.records) {
    const range = Option.all([
      Option.fromUndefinedOr(r.firstSequence),
      Option.fromUndefinedOr(r.lastSequence),
      Option.fromUndefinedOr(r.missing ?? r.messages),
    ])
    if (Option.isNone(range)) continue
    const [from, to, count] = range.value
    const label = outcome(r)
    const prev = ranges.at(-1)
    if (
      prev !== undefined &&
      label !== "Received" &&
      prev.label === label &&
      prev.to + 1 === from &&
      prev.count === prev.to - prev.from + 1 &&
      count === to - from + 1
    ) {
      prev.to = to
      prev.count += count
      prev.items.push(r)
    } else ranges.push({ label, count, from, to, items: [r] })
  }
  return ranges
}

export const channelActivity = (
  ui: TemplateUI,
  model: ConnectionModel,
  channel: Connection,
  selected: TransportRecord | undefined,
  select: Select,
): Child => {
  const ranges = sequenceRanges(channel)
  const fact = (label: string, value: string) => ui.el("span", {}, label, ui.el("strong", {}, value))
  return ui.fragment(
    ui.when(ranges.length > 0, () =>
      ui.el(
        "section",
        { class: "cx-sequences" },
        ui.el(
          "div",
          { class: "cx-title" },
          "Sequence numbers",
          ui.el(
            "small",
            {},
            Bool.match(channel.partial, {
              onTrue: () => "Retained range",
              onFalse: () => "All attempts · grouped by outcome",
            }),
          ),
        ),
        ui.el(
          "div",
          { class: "cx-ranges" },
          ...ranges.map(({ label, count, from, to, items }) =>
            ui.el(
              "button",
              {
                type: "button",
                class: "cx-range",
                "data-outcome": label,
                style: `flex-grow:${Math.min(count, 24)}`,
                "aria-pressed": String(items.some((r) => r === selected)),
                on: { click: () => select(items[0]) },
              },
              ui.el(
                "span",
                { class: "cx-blocks", "aria-hidden": "true" },
                ...Array.from({ length: Math.min(36, count) }, () => ui.el("i", {})),
              ),
              ui.el("strong", {}, `${label}  ${count}`),
              ui.el(
                "span",
                { class: "mono" },
                Bool.match(from === to, { onTrue: () => String(from), onFalse: () => `${from} – ${to}` }),
              ),
            ),
          ),
        ),
        ui.when(selected?.phase === "gap", () =>
          ui.el(
            "div",
            { class: "cx-note" },
            svgIcon(ui, "history"),
            "Replayed messages are included in the received count. Missing numbers are outside that count.",
          ),
        ),
      ),
    ),
    ui.when(channel.windows.length > 0 && selected?.phase === "activity", () =>
      ui.el(
        "section",
        { class: "cx-windows" },
        ui.el(
          "div",
          { class: "cx-title" },
          "Activity windows",
          ui.el(
            "small",
            {},
            [
              units(channel.messages, "received"),
              ...Arr.fromNullishOr(channel.replayed).map((n) => `${n} replayed`),
            ].join(" · "),
          ),
        ),
        ui.el(
          "div",
          { class: "cx-window cx-heading" },
          ...["Window end", "Sequence range", "Received", "Replayed", "Duration"].map((s) => ui.el("span", {}, s)),
        ),
        ...channel.windows.map((w) =>
          ui.el(
            "button",
            {
              class: "cx-window",
              key: w.key,
              type: "button",
              "aria-pressed": String(selected === w),
              on: { click: () => select(w) },
            },
            ui.el("span", {}, timestamp(model, w.at)),
            ui.el("span", {}, sequenceLabel(w)),
            ui.el("span", {}, w.messages ?? "—"),
            ui.el("span", {}, w.replayed ?? "—"),
            ui.el("span", {}, elapsed(w.elapsedMs)),
          ),
        ),
      ),
    ),
    ui.when(selected?.phase === "reconnecting", () =>
      ui.option(
        Arr.findFirst(channel.attempts, (a) => a.attempt === selected?.attempt),
        (a) =>
          ui.el(
            "section",
            { class: "cx-between" },
            ui.el("div", { class: "cx-title" }, "Between attempts"),
            fact(
              "Previous close",
              Option.match(
                Option.fromUndefinedOr(channel.attempts.find((prev) => prev.attempt === a.attempt - 1)?.closeAt),
                {
                  onSome: (at) => timestamp(model, at),
                  onNone: () => "—",
                },
              ),
            ),
            fact("Retry started", timestamp(model, selected?.at ?? model.startAt)),
            fact("Closed to retry", elapsed(a.retryMs)),
            fact("Time to open", elapsed(a.timeToOpenMs)),
            ui.el(
              "div",
              { class: "cx-note" },
              svgIcon(ui, "clock"),
              "Elapsed time alone cannot identify missing messages.",
            ),
          ),
      ),
    ),
  )
}
