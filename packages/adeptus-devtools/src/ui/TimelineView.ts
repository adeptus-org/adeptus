import { formatMs, formatHrefSegments } from "../TraceLabels"
import { linked, visibleByPolicy } from "../RecordingPolicy"
import { filterStrip } from "./EventActions"
import { Array as Arr, Boolean as Bool, Effect, Option, SubscriptionRef } from "effect"
import type { Journal } from "@adeptus/core"
import * as Rows from "../Rows"
import { Page } from "@adeptus/core/web"
import { ScrollArea, SegmentedControl } from "@adeptus/ui"
import { AdvisorDrawer, ConnectionBanner } from "./TimelineNotices"
import { renderStats } from "../RenderStats"
import { timelineModel, timelineWindow } from "../TimelineModel"
import { timeLabel } from "../TimelineTiming"
import { gapSummary, milestones } from "./TimelineSummary"
import { eventRow, spanBranch } from "./SpanTree"
import { ScrubberBar } from "./ScrubberBar"
import { messageCount } from "../TraceDetails"
import { KIND_META, PHASE_COLOR } from "./TraceColors"
import { journalEvents, latestVisible, navigationGroups, showing, showsEveryRow } from "../TimelineGroups"
import { TimelineIndex } from "../TimelineIndex"
import { Overhead } from "../Overhead"
import { DevtoolsStore } from "../Store"
import { Timeline } from "../Timeline"
import { compareView } from "./CompareView"
import { atCommit, openNavigation } from "../ConnectionSelection"
import { isSelect, isInput } from "./DomTargets"
import { DockedElementCard } from "./ElementInspector"
import { svgIcon } from "./Icons"

const renderTailBreakdown = (ui: Page.TemplateUI, rawEvents: ReadonlyArray<Journal.RouterEvent>) => {
  const stats = renderStats(rawEvents)
  const { totals, totalMs, draws } = stats
  const entries = Array.from(totals)
  const counts = [
    Bool.match(draws === 1, { onTrue: () => "1 draw", onFalse: () => `${draws} draws` }),
    ...Rows.drawDetails(stats),
  ]

  return ui.when(draws > 0 || entries.length > 0, () =>
    ui.el(
      "div",
      { class: "tail-box" },
      ui.el(
        "div",
        { class: "tail-head" },
        `RENDER PHASES · ${timeLabel(totalMs)} EXCLUDING OVERLAP`,
        ui.el("span", { class: "tail-count" }, counts.join(" · ")),
      ),
      ui.el(
        "div",
        { class: "tail-bar" },
        ...entries.map(([phase, ms]) =>
          ui.el("div", {
            class: "tail-seg",
            title: `${phase}: ${formatMs(ms)}`,
            style: `width:${(ms / totalMs) * 100}%;background:${PHASE_COLOR[phase] ?? "var(--k-dom)"}`,
          }),
        ),
      ),
      ui.el(
        "div",
        { class: "tail-legend" },
        ...entries.map(([phase, ms]) =>
          ui.el(
            "span",
            { class: "tail-leg-item" },
            ui.el("span", { class: "tail-swatch", style: `background:${PHASE_COLOR[phase] ?? "var(--k-dom)"}` }),
            ui.el("span", { class: "tail-leg-name" }, phase),
            ui.el("span", { class: "tail-leg-ms" }, formatMs(ms)),
          ),
        ),
      ),
    ),
  )
}

const toggle =
  <A>(value: A) =>
  (previous: ReadonlySet<A>): ReadonlySet<A> => {
    const next = new Set(previous)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    return next
  }

/** Main Trace v2 + Raw Events Timeline powered by `@adeptus/ui` `SegmentedControl`. */
const Waterfall = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline, index: TimelineIndex, overhead: Overhead },
    follows: ({ store, timeline, index }) => ({
      navigationEntry: timeline.navigationEntry,
      policy: timeline.policy,
      recording: index.state,
      selectedEntry: timeline.selectedEntry,
      travelling: timeline.travelling,
      searchQuery: timeline.searchQuery,
      shownKinds: timeline.shownKinds,
      collapsedGroups: timeline.collapsedGroups,
      comparePair: timeline.comparePair,
      timelineWindow: timeline.timelineWindow,
      traceTick: store.traceView.tick,
      scaleTick: store.scaleMode.tick,
    }),
  },
  (
    { navigation }: { navigation?: boolean },
    { store, timeline, overhead },
    ui,
    {
      navigationEntry,
      policy,
      recording,
      selectedEntry,
      travelling,
      searchQuery,
      shownKinds,
      collapsedGroups,
      comparePair,
      timelineWindow: size,
    },
  ) => {
    overhead.redrawing()
    // Each batch draws the latest operations from the index: no view reads the whole recording.
    const entries = recording.rows
    const viewMode = Bool.match(navigation === true, {
      onTrue: () => "spans",
      onFalse: () => store.traceView.instance.api.getValue() ?? "spans",
    })
    const scaleMode = store.scaleMode.instance.api.getValue() ?? "fit"
    const { navigations, current, commit } = navigationGroups(
      Bool.match(navigation === true, {
        onTrue: () => recording.groups.all(),
        onFalse: () => [],
      }),
      navigationEntry,
    )
    const active = current?.group
    // A link from Connections opens the navigation independently of Timeline filters.
    // Only the latest operations are measured and drawn until the reader asks for more.
    const { shown, hidden } = Bool.match(navigation === true, {
      onTrue: () => ({ shown: Arr.fromNullishOr(active).map((g) => ({ ...g, visible: g.items })), hidden: 0 }),
      onFalse: () =>
        latestVisible(
          recording.groups,
          size,
          showing(shownKinds, searchQuery, visibleByPolicy(policy, entries)),
          showsEveryRow(shownKinds, searchQuery, policy),
        ),
    })
    const { traces, fold, canFold, toggleAll } = timelineModel(shown, {
      spans: viewMode === "spans",
      sharedScale: scaleMode === "shared",
      searching: !navigation && (searchQuery.trim().length > 0 || !!policy.only || !!policy.chain),
      collapsedGroups,
    })
    const selection = {
      store,
      timeline,
      entries,
      selectedEntry,
      travelling,
      chain: linked(entries, selectedEntry?.raw),
    }
    const toggleGroup = (key: string) => SubscriptionRef.update(timeline.collapsedGroups, toggle(key))
    const foldLabel = Bool.match(fold, { onTrue: () => "Collapse all", onFalse: () => "Expand all" })
    const foldTitle = `${foldLabel} branches`
    const comparison = Option.fromUndefinedOr(comparePair).pipe(
      Option.filter(() => !navigation),
      Option.filter(([a, b]) => a !== b),
      Option.flatMap((pair) =>
        Option.all([
          Option.fromUndefinedOr(recording.groups.byId(pair[0])),
          Option.fromUndefinedOr(recording.groups.byId(pair[1])),
        ]),
      ),
    )
    return ui.el(
      "div",
      { style: "display:contents" },
      ui.option(comparison, ([a, b]) =>
        compareView(
          ui,
          { ...a, rawEvents: journalEvents(a.items) },
          { ...b, rawEvents: journalEvents(b.items) },
          () => {
            Effect.runSync(SubscriptionRef.set(timeline.comparePair, undefined))
          },
        ),
      ),
      // Time-travel banner
      ui.when(travelling !== undefined, () =>
        ui.el(
          "div",
          { class: "tt-banner" },
          ui.el(
            "div",
            { class: "tt-text" },
            ui.el("div", { class: "tt-title" }, `Showing the screen as it was at #${travelling}`),
            ui.el("div", { class: "tt-sub" }, "The page is frozen. New events keep arriving."),
          ),
          ui.el(
            "button",
            { class: "btn-warn", type: "button", on: { click: () => timeline.travelTo(undefined) } },
            "Back to live",
          ),
        ),
      ),
      ui.when(navigation === true, () =>
        ui.el(
          "div",
          { class: "trace-bar navigation-index" },
          svgIcon(ui, "navigate", 16),
          ui.el(
            "select",
            {
              "aria-label": "Inspect navigation",
              on: {
                change: (event) => {
                  const id = Option.getOrUndefined(
                    Option.map(Option.liftPredicate(event.currentTarget, isSelect), (s) => s.value),
                  )
                  const target = navigations.find((n) => n.group.id === id)
                  return Option.match(Option.fromUndefinedOr(target?.end ?? target?.start), {
                    onNone: () => Effect.void,
                    onSome: (entry) => openNavigation(store, timeline, entry),
                  })
                },
              },
            },
            ...navigations.map(({ group: g, navId }) =>
              ui.el(
                "option",
                { value: g.id, selected: g === active },
                `#${navId}  ${g.verb}  ${g.href}  ·  ${g.outcomeLabel}`,
              ),
            ),
          ),
          ui.option(Option.fromUndefinedOr(commit), (entry) =>
            ui.el(
              "button",
              { class: "btn-ghost", type: "button", on: { click: () => atCommit(store, entry) } },
              svgIcon(ui, "connections"),
              "Connections at commit",
            ),
          ),
        ),
      ),
      // Trace v2 SegmentedControls (Spans | Events + Fit navigation | Shared scale)
      ui.when(!navigation, () =>
        ui.fragment(
          ui.el(
            "div",
            { class: "trace-bar" },
            SegmentedControl.Root(
              ui,
              store.traceView,
              { attrs: { class: "ui-seg", "aria-label": "Timeline view mode" } },
              SegmentedControl.Indicator(ui, store.traceView),
              SegmentedControl.Item(ui, store.traceView, { slotProps: { value: "spans" } }, "Spans"),
              SegmentedControl.Item(ui, store.traceView, { slotProps: { value: "events" } }, "Events"),
            ),
            ui.el(
              "label",
              { class: "search-box" },
              svgIcon(ui, "search", 15),
              ui.el("input", {
                "aria-label": "Filter timeline",
                placeholder: "Filter by route, key or event",
                value: searchQuery,
                on: {
                  input: (e) =>
                    Option.match(Option.liftPredicate(e.currentTarget, isInput), {
                      onSome: (input) => SubscriptionRef.set(timeline.searchQuery, input.value),
                      onNone: () => Effect.void,
                    }),
                },
              }),
            ),
            SegmentedControl.Root(
              ui,
              store.scaleMode,
              { attrs: { class: "ui-seg", "aria-label": "Timeline scale mode" } },
              SegmentedControl.Indicator(ui, store.scaleMode),
              SegmentedControl.Item(ui, store.scaleMode, { slotProps: { value: "fit" } }, "Fit navigation"),
              SegmentedControl.Item(ui, store.scaleMode, { slotProps: { value: "shared" } }, "Shared scale"),
            ),
          ),
          ui.el(
            "div",
            { class: "filter-bar" },
            ui.el(
              "div",
              { class: "dots", role: "group", "aria-label": "Event types" },
              ...Rows.Kind.literals.map((kind) => {
                const { label, color } = KIND_META[kind]
                const count = recording.kinds.get(kind) ?? 0
                const on = shownKinds.has(kind)
                return ui.el(
                  "button",
                  {
                    class: Bool.match(on, { onTrue: () => "dot-btn on", onFalse: () => "dot-btn" }),
                    type: "button",
                    title: `Toggle ${label}`,
                    "aria-pressed": String(on),
                    style: `--k-dot:${color}`,
                    on: { click: () => SubscriptionRef.update(timeline.shownKinds, toggle(kind)) },
                  },
                  ui.el("span", { class: "swatch" }),
                  ui.el("span", { class: "dot-lbl" }, label),
                  ui.el("span", { class: "dot-cnt" }, String(count)),
                )
              }),
            ),
            ui.when(canFold, () =>
              ui.el(
                "button",
                {
                  class: "fold-all",
                  type: "button",
                  "aria-label": foldTitle,
                  title: foldTitle,
                  on: { click: () => SubscriptionRef.update(timeline.collapsedGroups, toggleAll) },
                },
                svgIcon(ui, Bool.match(fold, { onTrue: () => "fold", onFalse: () => "unfold" }), 15),
                ui.el("span", {}, foldLabel),
              ),
            ),
          ),
          filterStrip(ui, timeline, policy),
        ),
      ),
      // Scrollable timeline groups powered by `@adeptus/ui` `ScrollArea`
      ScrollArea.Root(
        ui,
        timeline.timelineScroll,
        { attrs: { class: "ui-scroll-root" } },
        ScrollArea.Viewport(
          ui,
          timeline.timelineScroll,
          { attrs: { class: "ui-scroll-viewport" } },
          ScrollArea.Content(
            ui,
            timeline.timelineScroll,
            {},
            ui.when(shown.length === 0, () =>
              ui.el("div", { class: "empty" }, "No events to display. Check the filters or navigate in the app."),
            ),
            ui.when(hidden > 0, () =>
              ui.el(
                "button",
                {
                  class: "btn-ghost show-earlier",
                  type: "button",
                  on: { click: () => SubscriptionRef.update(timeline.timelineWindow, (n) => n + timelineWindow) },
                },
                `Show ${Math.min(hidden, timelineWindow)} earlier operations · ${hidden} not drawn`,
              ),
            ),
            ...traces.map(({ grp, key, isCollapsed, timing, trace, messages, hasSsr }) =>
              ui.el(
                "div",
                { class: "nav-group" },
                ui.el(
                  "button",
                  {
                    type: "button",
                    class: "grp-head",
                    "aria-expanded": String(!isCollapsed),
                    title: grp.href,
                    on: { click: () => toggleGroup(key) },
                  },
                  svgIcon(ui, "forward", 14),
                  ui.el("span", { class: "grp-verb" }, grp.verb),
                  ui.when(hasSsr, () => ui.el("span", { class: "ev-ssr" }, "SSR")),
                  ui.el(
                    "span",
                    { class: "grp-href" },
                    ...formatHrefSegments(grp.href).map((seg) =>
                      Bool.match(seg.isId, {
                        onTrue: () => ui.el("span", { class: "href-id" }, seg.text),
                        onFalse: () => ui.text(seg.text),
                      }),
                    ),
                  ),
                  ui.when(grp.by !== undefined && grp.by !== "initial", () =>
                    ui.el("span", { class: "grp-by" }, `by ${grp.by}`),
                  ),
                  ui.el("span", { class: `grp-pill ${grp.outcome}` }, grp.outcomeLabel),
                  ui.option(messages, (n) =>
                    ui.el(
                      "span",
                      {
                        class: "grp-ms",
                        title:
                          "Retained messages for the entire channel across all attempts. This channel uses its own time scale.",
                      },
                      messageCount(n),
                      ui.when(grp.visible.length < grp.items.length, () => ui.text(" · channel total")),
                    ),
                  ),
                  ui.when(!grp.independent, () =>
                    ui.el(
                      "span",
                      { class: "grp-ms", title: "From operation start to completion, excluding later activity" },
                      Option.match(Option.fromUndefinedOr(timing.elapsed), { onNone: () => "—", onSome: timeLabel }),
                    ),
                  ),
                ),
                ui.when(!isCollapsed, () => milestones(ui, timing)),
                ui.option(trace, ({ scale, gaps, ticks, branches }) => {
                  const state = { ...selection, scale, ticks, points: timing.milestones }
                  return ui.fragment(
                    ui.el(
                      "div",
                      { class: "ruler-row" },
                      ui.el("span", {}, "OPERATION"),
                      ui.el(
                        "div",
                        { class: "ruler-track" },
                        ...ticks.map((t) =>
                          ui.el(
                            "span",
                            {
                              class: Bool.match(t.pct >= 88, {
                                onTrue: () => "ruler-tick end",
                                onFalse: () => "ruler-tick",
                              }),
                              style: `left:${t.pct}%`,
                            },
                            t.label,
                          ),
                        ),
                      ),
                      ui.el("span", { class: "ruler-time" }, "TIME"),
                    ),
                    gapSummary(ui, gaps, scale),
                    ...branches.map((branch) =>
                      spanBranch(ui, state, branch, branch.closed, () => toggleGroup(branch.key)),
                    ),
                    renderTailBreakdown(ui, journalEvents(grp.visible)),
                  )
                }),
                ui.when(!isCollapsed && viewMode === "events", () =>
                  ui.fragment(...grp.visible.map((entry) => eventRow(ui, selection, entry))),
                ),
              ),
            ),
          ),
        ),
      ),
    )
  },
)

// Keep independent subscriptions on siblings. Only the prepared timeline
// entries drive the waterfall, never the same batch of raw journal events.
export const TimelineView = Page.component(
  { uses: { store: DevtoolsStore } },
  (props: { navigation?: boolean }, { store }, ui) =>
    ui.el(
      "div",
      { class: "main-col" },
      ui.when(store.mode !== "popout", () => DockedElementCard(ui, {})),
      AdvisorDrawer(ui, {}),
      ui.when(store.mode === "popout", () => ConnectionBanner(ui, {})),
      Waterfall(ui, props),
      ui.when(store.mode !== "popout", () => ScrubberBar(ui, {})),
    ),
)
