import { Array as Arr, Boolean as Bool, Effect, Match, Option, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { findings as advise } from "../Advisor"
import { Overhead } from "../Overhead"
import { TimelineIndex } from "../TimelineIndex"
import type { AdvisorFinding, FindingSeverity } from "../Advisor"
import { DevtoolsStore } from "../Store"
import type { DevtoolsStoreShape } from "../Store"
import { Timeline, type TimelineEntry, type TimelineShape } from "../Timeline"
import { exportJournal } from "./ExportJournal"
import { svgIcon } from "./Icons"

export const selectTimelineEntry = (store: DevtoolsStoreShape, timeline: TimelineShape, entry: TimelineEntry) =>
  Match.value(store.mode).pipe(
    Match.when("popout", () =>
      Effect.andThen(
        SubscriptionRef.set(timeline.selectedEntry, entry),
        Effect.sync(() => {
          store.inspectorTabs.instance.api.setValue("event")
        }),
      ),
    ),
    Match.when("docked", () =>
      SubscriptionRef.update(timeline.selectedEntry, (previous) =>
        Option.getOrUndefined(Option.liftPredicate(entry, (candidate) => candidate !== previous)),
      ),
    ),
    Match.exhaustive,
  )

const showFinding = (store: DevtoolsStoreShape, timeline: TimelineShape, finding: AdvisorFinding) =>
  Effect.flatMap(SubscriptionRef.get(timeline.entries), (entries) => {
    const target = Arr.findFirst(
      entries,
      ({ raw }) =>
        "_tag" in raw &&
        raw.seq === finding.targetSeq &&
        (raw.origin ?? "client") === (finding.targetOrigin ?? "client"),
    )
    return Option.match(target, {
      onSome: (entry) => selectTimelineEntry(store, timeline, entry),
      onNone: () => Effect.void,
    })
  })

const severityClass: Record<FindingSeverity, string> = {
  problem: "tag-pill bad",
  suggestion: "tag-pill warn",
}

const findingsCount = Match.type<number>().pipe(
  Match.when(0, () => "No findings in this recording"),
  Match.when(1, () => "1 finding"),
  Match.orElse((count) => `${count} findings`),
)

const AdvisorBody = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline, index: TimelineIndex, overhead: Overhead },
    follows: ({ store, index }) => ({
      recording: index.state,
      snapshot: store.snapshot,
      dismissedFindings: store.dismissedFindings,
    }),
  },
  (_props: {}, { store, timeline, overhead }, ui, { recording, snapshot, dismissedFindings }) => {
    overhead.redrawing()
    const findings = advise(recording.evidence, snapshot).filter((f) => !dismissedFindings.has(f.id))
    return ui.el(
      "div",
      { class: "advisor-drawer" },
      ui.el(
        "div",
        { class: "advisor-head" },
        ui.el("span", { class: "sec-title" }, "Advisor"),
        ui.el("span", { class: "prop-ro" }, findingsCount(findings.length)),
        ui.el(
          "button",
          {
            class: "icon-btn",
            type: "button",
            style: "margin-left:auto",
            title: "Close Advisor",
            on: { click: () => SubscriptionRef.set(store.advisorOpen, false) },
          },
          svgIcon(ui, "close", 13),
        ),
      ),
      ...findings.map((f) =>
        ui.el(
          "div",
          { class: `advisor-card ${f.severity}` },
          ui.el(
            "div",
            { class: "advisor-card-top" },
            ui.el("span", { class: severityClass[f.severity] }, f.severity),
            ui.el("span", { class: "advisor-title" }, f.title),
            ui.el("span", { class: "advisor-gain" }, f.gain),
          ),
          ui.el("div", { class: "advisor-detail" }, f.detail),
          ui.el(
            "div",
            { class: "advisor-foot" },
            ...f.evidence.map((ev) => ui.el("span", { class: "span-chip" }, ev)),
            ui.when(f.targetSeq !== undefined, () =>
              ui.el(
                "button",
                {
                  class: "btn-ghost",
                  type: "button",
                  style: "margin-left:auto",
                  on: { click: () => showFinding(store, timeline, f) },
                },
                "Show in timeline",
              ),
            ),
            ui.el(
              "button",
              {
                class: "btn-ghost",
                type: "button",
                style: Bool.match(f.targetSeq === undefined, { onTrue: () => "margin-left:auto", onFalse: () => "" }),
                on: {
                  click: () =>
                    SubscriptionRef.update(store.dismissedFindings, (prev) => {
                      const next = new Set(prev)
                      next.add(f.id)
                      return next
                    }),
                },
              },
              "Dismiss",
            ),
          ),
        ),
      ),
    )
  },
)

export const AdvisorDrawer = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ open: store.advisorOpen }),
  },
  (_props: {}, _services, ui, { open }) =>
    ui.el(
      "div",
      { style: "display:contents" },
      ui.when(open, () => AdvisorBody(ui, {})),
    ),
)

const OfflineCount = Page.component(
  {
    uses: { timeline: Timeline },
    follows: ({ timeline }) => ({ entries: timeline.entries }),
  },
  ({ lastSeen }: { lastSeen: number | undefined }, _services, ui, { entries }) => {
    const status = Option.match(Option.fromUndefinedOr(lastSeen), {
      onSome: (at) => `last at ${new Date(at).toTimeString().slice(0, 8)}`,
      onNone: () => "waiting to reconnect",
    })
    return ui.el("div", { class: "lost-meta" }, `${entries.size} events kept · ${status}`)
  },
)

const lostBanner = (
  ui: Page.TemplateUI,
  store: DevtoolsStoreShape,
  timeline: TimelineShape,
  lastSeen: number | undefined,
) =>
  ui.el(
    "div",
    { class: "lost-banner" },
    ui.el("div", { class: "lost-head" }, svgIcon(ui, "unplug", 15), ui.el("span", {}, "App tab went away")),
    OfflineCount(ui, { lastSeen }),
    ui.el("div", { class: "lost-progress", "aria-hidden": "true" }, ui.el("div", { class: "lost-progress-bar" })),
    ui.el(
      "div",
      { class: "lost-actions" },
      ui.el(
        "button",
        {
          class: "btn-ghost",
          type: "button",
          on: {
            click: () => {
              void store.tabPopover.instance.api.open()
            },
          },
        },
        svgIcon(ui, "layers", 13),
        "Pick another tab",
      ),
      ui.el(
        "button",
        {
          class: "btn-ghost",
          type: "button",
          on: { click: (ev) => exportJournal(timeline, ev.currentTarget) },
        },
        svgIcon(ui, "download", 13),
        "Export journal",
      ),
    ),
  )

export const ConnectionBanner = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline },
    follows: ({ store }) => ({ popoutTabs: store.popoutTabs }),
  },
  (_props: {}, { store, timeline }, ui, { popoutTabs }) =>
    Bool.match(!popoutTabs.connected && popoutTabs.selectedTabId !== undefined, {
      onTrue: () => lostBanner(ui, store, timeline, popoutTabs.lastSeen),
      onFalse: () => ui.el("div", { hidden: true }),
    }),
)
