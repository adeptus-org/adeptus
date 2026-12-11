import { Boolean as Bool, Effect, SubscriptionRef } from "effect"
import { Inspector } from "effect-router"
import type { Journal } from "effect-router"
import type { Rows } from "effect-router/devtools"
import { Page } from "effect-router/web"
import { ScrollArea, SegmentedControl, Slider, Toolbar } from "effect-router-ui"
import { DevtoolsStore } from "../Store"
import type { TimelineEntry } from "../Store"
import { DockedElementCard, inlineEventDetail } from "./ElementInspector"
import { svgIcon } from "./Icons"

const KIND_META: ReadonlyArray<{ readonly kind: Rows.Kind; readonly label: string; readonly color: string }> = [
  { kind: "navigation", label: "nav", color: "var(--k-nav)" },
  { kind: "load", label: "loads", color: "var(--k-load)" },
  { kind: "action", label: "actions", color: "var(--k-action)" },
  { kind: "cache", label: "cache", color: "var(--k-cache)" },
  { kind: "guard", label: "guards", color: "var(--k-guard)" },
  { kind: "optimistic", label: "optimistic", color: "var(--k-opt)" },
  { kind: "hydration", label: "ssr", color: "var(--k-ssr)" },
  { kind: "dom", label: "dom", color: "var(--k-dom)" },
]

const colorOf = (kind: Rows.Kind): string => KIND_META.find((m) => m.kind === kind)?.color ?? "var(--text-3)"

interface NavGroup {
  readonly id: string
  readonly verb: string
  readonly href: string
  readonly by?: string | undefined
  readonly startAt: number
  readonly endAt: number
  readonly outcome: "good" | "bad" | "muted"
  readonly outcomeLabel: string
  readonly items: Array<TimelineEntry>
}

const buildGroups = (entries: ReadonlyArray<TimelineEntry>): ReadonlyArray<NavGroup> => {
  const groups: Array<NavGroup> = []
  let current: NavGroup | undefined
  entries.forEach((entry, idx) => {
    if (entry.groupHeader) {
      current = {
        id: `grp-${idx}-${entry.seq}`,
        verb: entry.groupHeader.verb,
        href: entry.groupHeader.href,
        by: entry.groupHeader.by,
        startAt: entry.at,
        endAt: entry.at,
        outcome: "muted",
        outcomeLabel: "in flight",
        items: [entry],
      }
      groups.push(current)
      return
    }
    if (!current) {
      current = {
        id: `grp-init-${idx}`,
        verb: "SESSION",
        href: "/",
        startAt: entry.at,
        endAt: entry.at,
        outcome: "good",
        outcomeLabel: "ready",
        items: [],
      }
      groups.push(current)
    }
    current.items.push(entry)
    const nextEnd = Math.max(current.endAt, entry.at)
    const raw = entry.raw as { readonly _tag?: string; readonly outcome?: string; readonly status?: string }
    if (raw._tag === "NavigationEnded") {
      current = {
        ...current,
        endAt: nextEnd,
        outcome: raw.outcome === "committed" ? "good" : raw.outcome === "failed" ? "bad" : "muted",
        outcomeLabel: raw.outcome ?? "done",
      }
      groups[groups.length - 1] = current
    } else if (raw._tag === "ActionRun" && raw.status !== "pending") {
      current = {
        ...current,
        endAt: nextEnd,
        outcome: raw.status === "done" ? "good" : raw.status === "error" ? "bad" : "muted",
        outcomeLabel: raw.status === "done" ? "committed" : (raw.status ?? "done"),
      }
      groups[groups.length - 1] = current
    } else {
      current = { ...current, endAt: nextEnd }
      groups[groups.length - 1] = current
    }
  })
  return groups
}

/** Bottom Time-Travel Scrubber with colored event ticks. */
const ScrubberBar = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      entries: store.entries,
      travelling: store.travelling,
    }),
  },
  (_props: {}, { store }, ui, { entries, travelling }) => {
    const seqEntries = entries.filter((e) => e.journalSeq !== undefined && e.journalSeq > 0)
    const total = seqEntries.length
    const curIdx = travelling !== undefined
      ? Math.max(0, seqEntries.findIndex((e) => e.journalSeq === travelling))
      : Math.max(0, total - 1)
    const stepLabel = total === 0 ? "0 events" : `#${curIdx + 1} of ${total}`

    return ui.el(
      "div",
      { class: "scrubber" },
      Toolbar.Root(
        ui,
        store.scrubToolbar,
        { attrs: { class: "scrub-top", "aria-label": "Time-travel controls" } },
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "First step", on: { click: () => store.stepTravel(-9999) } } }, svgIcon(ui, "first", 13)),
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "Previous step", on: { click: () => store.stepTravel(-1) } } }, svgIcon(ui, "prev", 13)),
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "Next step", on: { click: () => store.stepTravel(1) } } }, svgIcon(ui, "next", 13)),
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "Latest step", on: { click: () => store.stepTravel(9999) } } }, svgIcon(ui, "last", 13)),
        ui.el("span", { class: "scrub-info" }, stepLabel),
        ui.el("span", { class: "scrub-hints" }, "←/→ step · Esc back to live"),
        Toolbar.Button(
          ui,
          store.scrubToolbar,
          {
            attrs: {
              class: travelling !== undefined ? "live-pill past" : "live-pill",
              on: { click: () => store.travelTo(undefined) },
            },
          },
          ui.el("span", { class: "dot", "aria-hidden": "true" }),
          travelling !== undefined ? `AT #${travelling}` : "LIVE",
        ),
      ),
      ui.when(total > 1, () =>
        Slider.Root(
          ui,
          store.scrubSlider,
          {
            attrs: {
              class: "ui-scrub-slider",
              on: {
                pointerdown: (e) => {
                  const sheet = (e.currentTarget as HTMLElement).closest(".sheet")
                  sheet?.classList.add("scrubbing")
                  const release = () => {
                    sheet?.classList.remove("scrubbing")
                    window.removeEventListener("pointerup", release)
                    window.removeEventListener("pointercancel", release)
                  }
                  window.addEventListener("pointerup", release, { once: true })
                  window.addEventListener("pointercancel", release, { once: true })
                },
              },
            },
          },
          Slider.Control(
            ui,
            store.scrubSlider,
            { attrs: { class: "ui-scrub-control" } },
            Slider.Track(
              ui,
              store.scrubSlider,
              { attrs: { class: "ui-scrub-track" } },
              Slider.Indicator(ui, store.scrubSlider, { attrs: { class: "ui-scrub-ind" } }),
              Slider.Thumb(ui, store.scrubSlider, { ariaLabel: "Time-travel step", attrs: { class: "ui-scrub-thumb" } }),
            ),
          ),
        )),
      ui.el(
        "div",
        { class: "tick-strip" },
        ...seqEntries.slice(-80).map((e) => {
          const isHere = travelling !== undefined && e.journalSeq === travelling
          return ui.el("button", {
            class: `tick${e.boundary ? " boundary" : ""}${isHere ? " active" : ""}`,
            type: "button",
            title: `#${e.journalSeq} ${e.row.title}`,
            style: `background:${colorOf(e.row.kind)};border:0;padding:0;cursor:pointer`,
            on: { click: () => store.travelTo(e.journalSeq) },
          })
        }),
      ),
    )
  },
)

/** Main Trace v2 + Raw Events Timeline powered by `effect-router-ui` `SegmentedControl`. */
export const TimelineView = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      entries: store.entries,
      selectedEntry: store.selectedEntry,
      travelling: store.travelling,
      searchQuery: store.searchQuery,
      shownKinds: store.shownKinds,
      collapsedGroups: store.collapsedGroups,
      popoutTabs: store.popoutTabs,
      traceTick: store.traceView.tick,
      scaleTick: store.scaleMode.tick,
    }),
  },
  (_props: {}, { store }, ui, { entries, selectedEntry, travelling, searchQuery, shownKinds, collapsedGroups, popoutTabs }) => {
    const isPopout = store.mode === "popout"
    const viewMode = (store.traceView.instance.api.getValue() ?? "spans") as "spans" | "events"
    const scaleMode = (store.scaleMode.instance.api.getValue() ?? "fit") as "fit" | "shared"
    const q = searchQuery.trim().toLowerCase()

    const filtered = entries.filter((e) => {
      if (!shownKinds.has(e.row.kind)) return false
      if (q.length === 0) return true
      return (
        e.row.title.toLowerCase().includes(q) ||
        e.row.detail.toLowerCase().includes(q) ||
        (e.key?.toLowerCase().includes(q) ?? false) ||
        (e.route?.toLowerCase().includes(q) ?? false) ||
        (e.groupHeader?.href.toLowerCase().includes(q) ?? false)
      )
    })

    const groups = buildGroups(filtered)
    const maxGroupSpan = groups.reduce((max, g) => Math.max(max, Math.max(20, Math.round(g.endAt - g.startAt))), 50)

    const toggleKind = (kind: Rows.Kind) =>
      SubscriptionRef.update(store.shownKinds, (prev) => {
        const next = new Set(prev)
        if (next.has(kind)) next.delete(kind)
        else next.add(kind)
        return next
      })

    const toggleGroup = (id: string) =>
      SubscriptionRef.update(store.collapsedGroups, (prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })

    const selectEntry = (entry: TimelineEntry) =>
      Effect.gen(function*() {
        const prev = yield* SubscriptionRef.get(store.selectedEntry)
        const next = prev === entry && !isPopout ? undefined : entry
        yield* SubscriptionRef.set(store.selectedEntry, next)
        if (isPopout) store.inspectorTabs.instance.api.setValue("event")
      })

    return ui.el(
      "div",
      { class: "main-col" },
      ui.when(!isPopout, () => DockedElementCard(ui, {})),
      // Pop-out disconnected banner
      ui.when(isPopout && !popoutTabs.connected && popoutTabs.selectedTabId !== undefined, () =>
        ui.el(
          "div",
          { class: "lost-banner" },
          ui.el("div", { class: "lost-head" }, "App tab went away"),
          ui.el("div", { class: "lost-meta" }, `${entries.length} events kept. Waiting to reconnect when the tab says hello.`),
        )),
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
            { class: "btn-warn", type: "button", on: { click: () => store.travelTo(undefined) } },
            "Back to live",
          ),
        )),
      // Trace v2 SegmentedControls (Spans | Events + Fit navigation | Shared scale)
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
        ui.when(isPopout, () =>
          ui.el("span", { class: "trace-hint" }, "Start and end events of the same thing become one bar. Events shows the raw journal.")),
        SegmentedControl.Root(
          ui,
          store.scaleMode,
          { attrs: { class: "ui-seg", "aria-label": "Timeline scale mode" } },
          SegmentedControl.Indicator(ui, store.scaleMode),
          SegmentedControl.Item(ui, store.scaleMode, { slotProps: { value: "fit" } }, "Fit navigation"),
          SegmentedControl.Item(ui, store.scaleMode, { slotProps: { value: "shared" } }, "Shared scale"),
        ),
      ),
      // Filter bar + kind dots
      ui.el(
        "div",
        { class: "filter-bar" },
        ui.el(
          "div",
          { class: "search-box" },
          svgIcon(ui, "search", 13),
          ui.el("input", {
            placeholder: "Filter by route, key, href...",
            value: searchQuery,
            on: {
              input: (e) => SubscriptionRef.set(store.searchQuery, (e.currentTarget as HTMLInputElement).value),
            },
          }),
        ),
        ui.el(
          "div",
          { class: "dots" },
          ...KIND_META.map((meta) => {
            const count = entries.filter((e) => e.row.kind === meta.kind).length
            const on = shownKinds.has(meta.kind)
            return ui.el(
              "button",
              {
                class: `dot-btn${isPopout ? " pill" : ""}${on ? " on" : ""}`,
                type: "button",
                title: `Toggle ${meta.label}`,
                on: { click: () => toggleKind(meta.kind) },
              },
              ui.el("span", { class: "swatch", style: `background:${meta.color}` }),
              Bool.match(isPopout, { onTrue: () => `${meta.label} ${count}`, onFalse: () => "" }),
            )
          }),
        ),
      ),
      // Scrollable timeline groups powered by `effect-router-ui` `ScrollArea`
      ScrollArea.Root(
        ui,
        store.timelineScroll,
        { attrs: { class: "ui-scroll-root" } },
        ScrollArea.Viewport(
          ui,
          store.timelineScroll,
          { attrs: { class: "ui-scroll-viewport" } },
          ScrollArea.Content(
            ui,
            store.timelineScroll,
            {},
            ui.when(groups.length === 0, () =>
              ui.el("div", { class: "empty" }, "No router events yet. Navigate or submit a form in the app.")),
            ...groups.map((grp) => {
          const isCollapsed = collapsedGroups.has(grp.id)
          const rawGroupEvents = grp.items
            .map((i) => i.raw)
            .filter((r): r is Journal.RouterEvent => typeof r === "object" && r !== null && "_tag" in r)
          const hasSsr = rawGroupEvents.some((e) => e.origin === "server")
          const collapsed = Inspector.collapseSpans(rawGroupEvents)
          const scaleMs = Bool.match(scaleMode === "shared", {
            onTrue: () => maxGroupSpan,
            onFalse: () => collapsed.totalMs,
          })
          const ticks = Inspector.computeRulerTicks(scaleMs)
          const hrefSegs = Inspector.formatHrefSegments(grp.href)

          return ui.el(
            "div",
            { class: "nav-group" },
            // Group header
            ui.el(
              "div",
              { class: "grp-head", on: { click: () => toggleGroup(grp.id) } },
              ui.el("span", { style: "color:var(--text-3);font-size:10px" }, isCollapsed ? "▸" : "▾"),
              ui.el("span", { class: "grp-verb" }, grp.verb),
              ui.when(hasSsr, () => ui.el("span", { class: "ev-ssr" }, "SSR")),
              ui.el(
                "span",
                { class: "grp-href" },
                ...hrefSegs.map((seg) =>
                  seg.isId ? ui.el("span", { class: "href-id" }, seg.text) : ui.text(seg.text)),
              ),
              ui.when(grp.by !== undefined, () => ui.el("span", { class: "grp-by" }, `by ${grp.by}`)),
              ui.el("span", { class: `grp-pill ${grp.outcome}` }, `● ${grp.outcomeLabel}`),
              ui.el("span", { class: "grp-ms" }, Inspector.formatMs(collapsed.totalMs)),
            ),
            // Group body
            ui.when(!isCollapsed && viewMode === "spans", () =>
              ui.fragment(
                // Critical path summary line
                ui.when(collapsed.criticalPath.length > 0 && collapsed.bottleneck !== undefined, () =>
                  ui.el(
                    "div",
                    { class: "crit-bar" },
                    ui.el("span", {}, "⚡ Commit waited on "),
                    ...collapsed.criticalPath.flatMap((step, i) => [
                      ...(i > 0 ? [ui.el("span", { class: "crit-arrow" }, "→")] : []),
                      ui.el(
                        "span",
                        { class: step.kind === "action" ? "crit-pill action" : "crit-pill load" },
                        `${step.label} ${Inspector.formatMs(step.millis)}`,
                      ),
                    ]),
                    ui.el(
                      "span",
                      { class: "crit-pct" },
                      `· ${collapsed.bottleneck!.label} is ${collapsed.bottleneck!.pct}% of the navigation`,
                    ),
                  )),
                // Per-navigation rounded ruler
                ui.el(
                  "div",
                  { class: "ruler-row" },
                  ui.el("span", {}, "SPAN"),
                  ui.el(
                    "div",
                    { class: "ruler-track" },
                    ...ticks.map((t) =>
                      ui.el("span", { class: "ruler-tick", style: `left:${t.pct}%` }, t.label)),
                  ),
                ),
                // Span rows
                ...collapsed.spans.map((span) => {
                  const matchEntry = grp.items.find((it) => it.journalSeq === span.seq)
                  const isSel = selectedEntry !== undefined && matchEntry === selectedEntry
                  const isHere = travelling !== undefined && span.seq === travelling
                  const isFuture = travelling !== undefined && span.seq > travelling
                  const leftPct = Math.min(96, Math.max(0, (span.startMs / scaleMs) * 100))
                  const widthPct = Math.min(100 - leftPct, Math.max(2, (span.durationMs / scaleMs) * 100))
                  const commitPct = collapsed.commitAtMs !== undefined
                    ? Math.min(99, Math.max(0, (collapsed.commitAtMs / scaleMs) * 100))
                    : undefined
                  const labelInside = widthPct >= 18

                  return ui.fragment(
                    ui.el(
                      "div",
                      {
                        class: `span-row${isSel ? " selected" : ""}${span.isBottleneck ? " bottleneck" : ""}${isHere ? " here" : ""}${isFuture ? " future" : ""}`,
                        on: { click: () => (matchEntry ? selectEntry(matchEntry) : Effect.void) },
                      },
                      ui.el(
                        "div",
                        { class: span.indented ? "span-label nested" : "span-label" },
                        ui.el("span", { class: "ev-stripe", style: `background:${colorOf(span.kind)}` }),
                        ui.when(span.origin === "server", () => ui.el("span", { class: "ev-ssr" }, "SSR")),
                        ui.el("span", { class: "span-name" }, span.label),
                        ...span.chips.map((c) => ui.el("span", { class: c.tone ? `span-chip ${c.tone}` : "span-chip" }, c.text)),
                      ),
                      ui.el(
                        "div",
                        { class: "span-track" },
                        ...ticks.map((t) => ui.el("span", { class: "grid-line", style: `left:${t.pct}%` })),
                        ui.when(commitPct !== undefined, () =>
                          ui.el("span", { class: "commit-line", style: `left:${commitPct}%` })),
                        Bool.match(span.shape === "bar", {
                          onTrue: () =>
                            ui.fragment(
                              ui.el(
                                "div",
                                {
                                  class: span.kind === "optimistic" ? "span-bar opt-bar" : "span-bar",
                                  style: `left:${leftPct}%;width:${widthPct}%;${span.kind === "optimistic" ? "" : `background:${colorOf(span.kind)}`}`,
                                },
                                labelInside ? span.barLabel : "",
                              ),
                              ui.when(!labelInside, () =>
                                ui.el(
                                  "span",
                                  { class: "span-bar-out", style: `left:${Math.min(86, leftPct + widthPct + 1.5)}%` },
                                  span.barLabel,
                                )),
                            ),
                          onFalse: () =>
                            ui.fragment(
                              ui.el("span", {
                                class: "span-diamond",
                                style: `left:${leftPct}%;background:${colorOf(span.kind)}`,
                              }),
                              ui.el(
                                "span",
                                { class: "span-bar-out", style: `left:${Math.min(82, leftPct + 2.5)}%` },
                                span.barLabel,
                              ),
                            ),
                        }),
                      ),
                    ),
                    ui.when(!isPopout && isSel && matchEntry !== undefined, () =>
                      inlineEventDetail(ui, store, matchEntry!)),
                  )
                }),
              )),
            // Raw Events mode
            ui.when(!isCollapsed && viewMode === "events", () =>
              ui.fragment(
                ...grp.items.map((entry) => {
                  const isSel = selectedEntry === entry
                  const isHere = travelling !== undefined && entry.journalSeq === travelling
                  const isFuture = travelling !== undefined && entry.journalSeq !== undefined && entry.journalSeq > travelling
                  return ui.fragment(
                    ui.el(
                      "div",
                      {
                        class: `ev-row${isSel ? " selected" : ""}${isHere ? " here" : ""}${isFuture ? " future" : ""}`,
                        on: { click: () => selectEntry(entry) },
                      },
                      ui.el("span", { class: "ev-seq" }, entry.seq),
                      ui.el(
                        "div",
                        { class: "ev-label" },
                        ui.el("span", { class: "ev-stripe", style: `background:${colorOf(entry.row.kind)}` }),
                        ui.el("span", { class: "ev-main" }, entry.row.title),
                        ui.el("span", { class: "ev-sub" }, entry.row.detail),
                      ),
                      ui.el("div", { class: "ev-gantt" }),
                      ui.el("span", { class: "ev-dur" }, entry.row.millis !== undefined ? `${entry.row.millis}ms` : ""),
                    ),
                    ui.when(!isPopout && isSel, () => inlineEventDetail(ui, store, entry)),
                  )
                }),
              )),
          )
        }),
          ),
        ),
      ),
      ScrubberBar(ui, {}),
    )
  },
)
