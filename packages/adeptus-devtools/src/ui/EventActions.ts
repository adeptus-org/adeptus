import { Array as Arr, Boolean as Bool, Effect, Option, SubscriptionRef } from "effect"
import type { Journal } from "@adeptus/core"
import { Page } from "@adeptus/core/web"
import { addRule, choices, linked, ruleLabel, sameRule, type Policy, type Rule } from "../RecordingPolicy"
import type { DevtoolsStoreShape } from "../Store"
import type { TimelineEntry, TimelineShape } from "../Timeline"
import { atCommit, inspectTransport } from "../ConnectionSelection"
import { operationLabels } from "./OperationLabels"
import { serverMillis } from "../TraceLabels"
import { htmlElement } from "./DomTargets"
import { selectTimelineEntry } from "./TimelineNotices"

const rulesFor = (ui: Page.TemplateUI, timeline: TimelineShape, event: Journal.RouterEvent) => {
  const fields = choices(event)
  const action = (label: string, title: string, apply: (current: Policy, rule: Rule) => Policy) =>
    ui.el(
      "button",
      {
        type: "button",
        class: "rule-action",
        title,
        on: {
          click: (e) => {
            const select = htmlElement(e.currentTarget)?.parentElement?.querySelector("select")
            const rule = Option.orElse(Arr.get(fields, select?.selectedIndex ?? 0), () => Arr.head(fields))
            return Option.match(rule, {
              onNone: () => Effect.void,
              onSome: (rule) => SubscriptionRef.update(timeline.policy, (p) => apply(p, rule)),
            })
          },
        },
      },
      label,
    )
  return ui.el(
    "div",
    { class: "event-rules" },
    ui.el(
      "select",
      { "aria-label": "Event field to filter" },
      ...fields.map((rule, index) => ui.el("option", { value: String(index) }, ruleLabel(rule))),
    ),
    action("Hide", "Hide matching rows without changing the recording", (p, r) => ({
      ...p,
      hidden: addRule(p.hidden, r),
    })),
    action("Mute", "Skip future matches in this panel’s recording. The router journal keeps them.", (p, r) => ({
      ...p,
      muted: addRule(p.muted, r),
    })),
    action("Isolate", "Show only matching rows", (p, r) => ({
      ...p,
      hidden: p.hidden.filter((h) => !sameRule(h, r)),
      only: r,
      chain: undefined,
    })),
  )
}

export const filterStrip = (ui: Page.TemplateUI, timeline: TimelineShape, policy: Policy) => {
  const remove = (label: string, apply: (p: Policy) => Policy) =>
    ui.el(
      "button",
      {
        type: "button",
        title: `Remove · ${label}`,
        on: { click: () => SubscriptionRef.update(timeline.policy, apply) },
      },
      `${label} ×`,
    )
  const filters = [
    ...policy.hidden.map((r) =>
      remove(`Hidden · ${ruleLabel(r)}`, (p) => ({ ...p, hidden: p.hidden.filter((h) => h !== r) })),
    ),
    ...policy.muted.map((r) =>
      remove(`Muted · ${ruleLabel(r)}`, (p) => ({ ...p, muted: p.muted.filter((m) => m !== r) })),
    ),
    ...Option.toArray(
      Option.map(Option.fromUndefinedOr(policy.only), (r) =>
        remove(`Only · ${ruleLabel(r)}`, (p) => ({ ...p, only: undefined })),
      ),
    ),
    ...Option.toArray(
      Option.map(Option.fromUndefinedOr(policy.chain), () =>
        remove("Causal chain", (p) => ({ ...p, chain: undefined })),
      ),
    ),
  ]
  return ui.when(filters.length > 0, () =>
    ui.el("div", { class: "rule-strip", "aria-label": "Active timeline rules" }, ...filters),
  )
}

const linkLabel = ({ raw }: TimelineEntry) =>
  Option.match(
    Option.liftPredicate(raw, (e) => "_tag" in e),
    {
      onNone: () => "",
      onSome: (e) =>
        [
          e._tag,
          "phase" in e && e.phase,
          "status" in e && e.status,
          "outcome" in e && e.outcome,
          e._tag === "ActionRun" && e.server && `Server ${serverMillis(e.server.totalMs)}`,
        ]
          .filter(Boolean)
          .join(" · "),
    },
  )

export const eventActions = (
  ui: Page.TemplateUI,
  store: DevtoolsStoreShape,
  timeline: TimelineShape,
  entry: TimelineEntry,
  entries: Iterable<TimelineEntry>,
) => {
  const chain = linked(entries, entry.raw)
  const connected = chain.size > 1 ? Arr.filter(entries, (row) => chain.has(row.raw)) : []
  const follow = (row: TimelineEntry) =>
    Bool.match(store.mode === "docked", {
      onTrue: () =>
        Effect.andThen(
          Effect.sync(() => store.traceView.instance.api.setValue("events")),
          selectTimelineEntry(store, timeline, row),
        ),
      onFalse: () => selectTimelineEntry(store, timeline, row),
    })
  return ui.option(
    Option.liftPredicate(entry.raw, (e) => "_tag" in e),
    (event) =>
      ui.el(
        "div",
        { class: "event-tools" },
        ui.when(store.controls.runId === undefined && event._tag === "TransportRecorded", () =>
          ui.el(
            "button",
            {
              class: "rule-action",
              type: "button",
              on: { click: () => inspectTransport(store, entry) },
            },
            "Inspect in Connections",
          ),
        ),
        ui.when(
          store.controls.runId === undefined && event._tag === "NavigationEnded" && event.outcome === "committed",
          () =>
            ui.el(
              "button",
              {
                class: "rule-action",
                type: "button",
                on: { click: () => atCommit(store, entry) },
              },
              "Connections at commit",
            ),
        ),
        rulesFor(ui, timeline, event),
        ui.when(connected.length > 1, () =>
          ui.el(
            "section",
            { class: "causal" },
            ui.el(
              "div",
              { class: "causal-head" },
              `Causal chain · ${connected.length}`,
              ui.el(
                "button",
                {
                  class: "rule-action",
                  type: "button",
                  on: {
                    click: () =>
                      SubscriptionRef.update(timeline.policy, (p) => ({ ...p, chain: event, only: undefined })),
                  },
                },
                "Isolate chain",
              ),
            ),
            ui.el(
              "div",
              { class: "causal-steps" },
              ...operationLabels(connected).map(({ row, full, short }) => {
                return ui.el(
                  "button",
                  {
                    type: "button",
                    title: [linkLabel(row), row.row.title, full].join(" · "),
                    "aria-pressed": String(row.raw === entry.raw),
                    on: { click: () => follow(row) },
                  },
                  ui.el("span", {}, [row.row.title, row.row.badge].filter(Boolean).join(" · ")),
                  ui.el("small", {}, [short, linkLabel(row)].filter(Boolean).join("  /  ")),
                )
              }),
            ),
          ),
        ),
      ),
  )
}
