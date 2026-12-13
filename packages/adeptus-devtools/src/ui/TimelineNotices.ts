import { Array as Arr, Boolean as Bool, Effect, Match, Option, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { analyzeSession } from "../Advisor"
import type { AdvisorFinding, FindingSeverity } from "../Advisor"
import { DevtoolsStore } from "../Store"
import type { DevtoolsStoreShape, TimelineEntry } from "../Store"
import { exportJournal } from "./ExportJournal"
import { svgIcon } from "./Icons"

export const selectTimelineEntry = (store: DevtoolsStoreShape, entry: TimelineEntry) =>
  Match.value(store.mode).pipe(
    Match.when("popout", () => Effect.andThen(
      SubscriptionRef.set(store.selectedEntry, entry),
      Effect.sync(() => { store.inspectorTabs.instance.api.setValue("event") }),
    )),
    Match.when("docked", () => SubscriptionRef.update(store.selectedEntry, (previous) =>
      Option.getOrUndefined(Option.liftPredicate(entry, (candidate) => candidate !== previous)))),
    Match.exhaustive,
  )

const showFinding = (store: DevtoolsStoreShape, finding: AdvisorFinding) =>
  Effect.flatMap(SubscriptionRef.get(store.entries), (entries) => {
    const target = Arr.findFirst(entries, ({ raw }) =>
      "_tag" in raw && raw.seq === finding.targetSeq && (raw.origin ?? "client") === (finding.targetOrigin ?? "client"))
    return Option.match(target, {
      onSome: (entry) => selectTimelineEntry(store, entry),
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
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      rawEvents: store.rawEvents,
      snapshot: store.snapshot,
      dismissedFindings: store.dismissedFindings,
    }),
  },
  (_props: {}, { store }, ui, { rawEvents, snapshot, dismissedFindings }) => {
    const findings = analyzeSession(rawEvents, snapshot).filter((f) => !dismissedFindings.has(f.id))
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
                  on: { click: () => showFinding(store, f) },
                },
                "Show in timeline",
              )),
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
        )),
    )
  },
)

export const AdvisorDrawer = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ open: store.advisorOpen }),
  },
  (_props: {}, _services, ui, { open }) =>
    ui.el("div", { style: "display:contents" }, ui.when(open, () => AdvisorBody(ui, {}))),
)

const OfflineCount = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ entries: store.entries }),
  },
  ({ lastSeen }: { lastSeen: number | undefined }, _services, ui, { entries }) => {
    const status = Option.match(Option.fromUndefinedOr(lastSeen), {
      onSome: (at) => `last at ${new Date(at).toTimeString().slice(0, 8)}`,
      onNone: () => "waiting to reconnect",
    })
    return ui.el("div", { class: "lost-meta" }, `${entries.length} events kept · ${status}`)
  },
)

const lostBanner = (ui: Page.TemplateUI, store: DevtoolsStoreShape, lastSeen: number | undefined) =>
  ui.el(
    "div",
    { class: "lost-banner" },
    ui.el(
      "div",
      { class: "lost-head" },
      svgIcon(ui, "unplug", 15),
      ui.el("span", {}, "App tab went away"),
    ),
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
          on: { click: () => { void store.tabPopover.instance.api.open() } },
        },
        svgIcon(ui, "layers", 13),
        "Pick another tab",
      ),
      ui.el(
        "button",
        {
          class: "btn-ghost",
          type: "button",
          on: { click: (ev) => exportJournal(store, ev.currentTarget) },
        },
        svgIcon(ui, "download", 13),
        "Export journal",
      ),
    ),
  )

export const ConnectionBanner = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ popoutTabs: store.popoutTabs }),
  },
  (_props: {}, { store }, ui, { popoutTabs }) =>
    Bool.match(!popoutTabs.connected && popoutTabs.selectedTabId !== undefined, {
      onTrue: () => lostBanner(ui, store, popoutTabs.lastSeen),
      onFalse: () => ui.el("div", { hidden: true }),
    }),
)
