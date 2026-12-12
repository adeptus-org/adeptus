import { Boolean as Bool, Effect, SubscriptionRef } from "effect"
import { Inspector } from "effect-router"
import type { Journal } from "effect-router"
import type { Rows } from "effect-router/devtools"
import { Page } from "effect-router/web"
import { ScrollArea, SegmentedControl, Slider, Toolbar } from "effect-router-ui"
import { analyzeSession } from "../Advisor"
import { DevtoolsStore } from "../Store"
import type { TimelineEntry } from "../Store"
import { compareView } from "./CompareView"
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
      if (entry.groupHeader.verb === "INITIAL" && current && current.verb === "SESSION") {
        current = {
          ...current,
          verb: entry.groupHeader.verb,
          href: entry.groupHeader.href,
          by: entry.groupHeader.by,
          endAt: Math.max(current.endAt, entry.at),
          outcome: "muted",
          outcomeLabel: "in flight",
          items: [...current.items, entry],
        }
        groups[groups.length - 1] = current
        return
      }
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

const PHASE_COLOR: Record<string, string> = {
  decode: "var(--k-decode)",
  describe: "var(--k-describe)",
  template: "var(--k-template)",
  "dom-patch": "var(--k-patch)",
  "view-transition": "var(--k-transition)",
  paint: "var(--k-paint)",
}

const spanColorOf = (span: Inspector.TraceSpan): string => {
  const first = span.raw[0]
  if (first && first._tag === "RenderPhaseRecorded") {
    return PHASE_COLOR[first.phase] ?? colorOf(span.kind)
  }
  return colorOf(span.kind)
}

const renderTailBreakdown = (ui: Page.TemplateUI, rawEvents: ReadonlyArray<Journal.RouterEvent>) => {
  const totals = new Map<string, number>()
  let count = 0
  for (const ev of rawEvents) {
    if (ev._tag !== "RenderPhaseRecorded") continue
    if (ev.millis <= 0) continue
    totals.set(ev.phase, (totals.get(ev.phase) ?? 0) + ev.millis)
    count += 1
  }
  const entries = Array.from(totals.entries())
  const totalMs = entries.reduce((sum, [, ms]) => sum + ms, 0)
  if (entries.length === 0 || totalMs <= 0) return ui.fragment()

  return ui.el(
    "div",
    { class: "tail-box" },
    ui.el(
      "div",
      { class: "tail-head" },
      `WHERE THE ${Inspector.formatMs(Math.round(totalMs))} IN COMMIT PHASES WENT`,
      ui.el("span", { class: "tail-count" }, `${count} ${count === 1 ? "pass" : "passes"}`),
    ),
    ui.el(
      "div",
      { class: "tail-bar" },
      ...entries.map(([phase, ms]) =>
        ui.el("div", {
          class: "tail-seg",
          title: `${phase}: ${Inspector.formatMs(Math.round(ms))}`,
          style: `width:${Math.max(4, (ms / totalMs) * 100)}%;background:${PHASE_COLOR[phase] ?? "var(--k-dom)"}`,
        })),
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
          ui.el("span", { class: "tail-leg-ms" }, Inspector.formatMs(Math.round(ms))),
        )),
    ),
  )
}
export const ScrubberBar = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      entries: store.entries,
      travelling: store.travelling,
      comparePair: store.comparePair,
    }),
  },
  (_props: {}, { store }, ui, { entries, travelling, comparePair }) => {
    const isPopout = store.mode === "popout"
    const seqEntries = entries.filter((e) => e.journalSeq !== undefined && e.journalSeq > 0)
    const total = seqEntries.length
    const activeEntry = travelling !== undefined
      ? seqEntries.find((e) => e.journalSeq === travelling)
      : seqEntries[total - 1]
    const stepLabel = activeEntry !== undefined
      ? `#${activeEntry.journalSeq} · ${activeEntry.row.title}`
      : "0 events"
    const navGroups = buildGroups(entries).slice(-12)

    return ui.el(
      "footer",
      { class: isPopout ? "scrubber popout-footer" : "scrubber" },
      Toolbar.Root(
        ui,
        store.scrubToolbar,
        { attrs: { class: "scrub-top", "aria-label": "Time-travel controls" } },
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "First step", on: { click: () => store.stepTravel(-9999) } } }, svgIcon(ui, "first", 13)),
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "Previous step", on: { click: () => store.stepTravel(-1) } } }, svgIcon(ui, "prev", 13)),
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "Next step", on: { click: () => store.stepTravel(1) } } }, svgIcon(ui, "next", 13)),
        Toolbar.Button(ui, store.scrubToolbar, { attrs: { class: "icon-btn", title: "Latest step", on: { click: () => store.stepTravel(9999) } } }, svgIcon(ui, "last", 13)),
        ui.el("span", { class: "scrub-info" }, stepLabel),
        ui.el("span", { class: "scrub-hints" }, isPopout ? "←/→ step · ⌘-click compare A/B · Esc live" : "←/→ step · Esc live"),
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
      Bool.match(isPopout && navGroups.length > 0, {
        onTrue: () =>
          ui.el(
            "div",
            { class: "nav-minimap", role: "group", "aria-label": "Navigation minimap" },
            ...navGroups.map((grp, idx) => {
              const grpSeqs = grp.items.filter((e) => e.journalSeq !== undefined && e.journalSeq > 0)
              const lastSeq = grpSeqs[grpSeqs.length - 1]?.journalSeq
              const isFailed = grp.outcome === "bad"
              const containsHere = travelling !== undefined && grpSeqs.some((e) => e.journalSeq === travelling)
              const isActive = containsHere || (travelling === undefined && idx === navGroups.length - 1)
              const isA = comparePair?.[0] === grp.id
              const isB = comparePair !== undefined && comparePair[1] === grp.id && comparePair[0] !== comparePair[1]
              const cardClass = `mini-nav${isFailed ? " failed" : ""}${isActive ? " active" : ""}${isA ? " cmp-a" : ""}${isB ? " cmp-b" : ""}`
              return ui.el(
                "div",
                {
                  class: cardClass,
                  role: "button",
                  tabindex: 0,
                  title: `${grp.verb} ${grp.href} (${grp.items.length} events · ⌘-click to compare)`,
                  on: {
                    click: (ev) => {
                      if (ev.metaKey || ev.ctrlKey) {
                        ev.preventDefault()
                        return store.toggleCompareGroup(grp.id)
                      }
                      if (idx === navGroups.length - 1 && travelling !== undefined && lastSeq !== undefined) {
                        return store.travelTo(undefined)
                      }
                      return lastSeq !== undefined ? store.travelTo(lastSeq) : Effect.void
                    },
                  },
                },
                ui.el(
                  "div",
                  { class: "mini-href" },
                  ui.when(isA, () => ui.el("span", { class: "cmp-badge a" }, "A")),
                  ui.when(isB, () => ui.el("span", { class: "cmp-badge b" }, "B")),
                  grp.href,
                ),
                ui.el(
                  "div",
                  { class: "mini-bars" },
                  ...grp.items.slice(0, 28).map((e) => {
                    const isHere = travelling !== undefined && e.journalSeq === travelling
                    const h = e.boundary ? 12 : e.row.kind === "load" || e.row.kind === "action" ? 10 : 7
                    return ui.el("span", {
                      class: isHere ? "mini-bar here" : "mini-bar",
                      title: e.journalSeq !== undefined ? `#${e.journalSeq} ${e.row.title}` : e.row.title,
                      style: `height:${h}px;background:${colorOf(e.row.kind)}`,
                      on: {
                        click: (ev) => {
                          ev.stopPropagation()
                          return e.journalSeq !== undefined ? store.travelTo(e.journalSeq) : Effect.void
                        },
                      },
                    })
                  }),
                ),
              )
            }),
          ),
        onFalse: () =>
          ui.fragment(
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
          ),
      }),
    )
  },
)

/** Main Trace v2 + Raw Events Timeline powered by `effect-router-ui` `SegmentedControl`. */
export const TimelineView = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      entries: store.entries,
      rawEvents: store.rawEvents,
      snapshot: store.snapshot,
      selectedEntry: store.selectedEntry,
      travelling: store.travelling,
      searchQuery: store.searchQuery,
      shownKinds: store.shownKinds,
      collapsedGroups: store.collapsedGroups,
      popoutTabs: store.popoutTabs,
      comparePair: store.comparePair,
      advisorOpen: store.advisorOpen,
      dismissedFindings: store.dismissedFindings,
      traceTick: store.traceView.tick,
      scaleTick: store.scaleMode.tick,
    }),
  },
  (_props: {}, { store }, ui, { entries, rawEvents, snapshot, selectedEntry, travelling, searchQuery, shownKinds, collapsedGroups, popoutTabs, comparePair, advisorOpen, dismissedFindings }) => {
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

    const allGroups = buildGroups(entries)
    const cmpA = comparePair ? allGroups.find((g) => g.id === comparePair[0]) : undefined
    const cmpB = comparePair && comparePair[1] !== comparePair[0] ? allGroups.find((g) => g.id === comparePair[1]) : undefined
    const findings = analyzeSession(rawEvents, snapshot).filter((f) => !dismissedFindings.has(f.id))

    return ui.el(
      "div",
      { class: "main-col" },
      ui.when(!isPopout, () => DockedElementCard(ui, {})),
      ui.when(advisorOpen, () =>
        ui.el(
          "div",
          { class: "advisor-drawer" },
          ui.el(
            "div",
            { class: "advisor-head" },
            ui.el("span", { class: "sec-title" }, "Advisor"),
            ui.el("span", { class: "prop-ro" }, findings.length === 0 ? "All clear · no bottlenecks detected" : `${findings.length} ${findings.length === 1 ? "finding" : "findings"}`),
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
                ui.el("span", { class: f.severity === "problem" ? "tag-pill bad" : "tag-pill warn" }, f.severity),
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
                      on: {
                        click: () => {
                          const target = entries.find((e) => e.journalSeq === f.targetSeq)
                          return target ? selectEntry(target) : Effect.void
                        },
                      },
                    },
                    "Show in timeline",
                  )),
                ui.el(
                  "button",
                  {
                    class: "btn-ghost",
                    type: "button",
                    style: f.targetSeq === undefined ? "margin-left:auto" : "",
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
        )),
      ui.when(cmpA !== undefined && cmpB !== undefined, () =>
        compareView(
          ui,
          {
            id: cmpA!.id,
            verb: cmpA!.verb,
            href: cmpA!.href,
            rawEvents: cmpA!.items.map((i) => i.raw).filter((r): r is Journal.RouterEvent => typeof r === "object" && r !== null && "_tag" in r),
          },
          {
            id: cmpB!.id,
            verb: cmpB!.verb,
            href: cmpB!.href,
            rawEvents: cmpB!.items.map((i) => i.raw).filter((r): r is Journal.RouterEvent => typeof r === "object" && r !== null && "_tag" in r),
          },
          () => { Effect.runSync(SubscriptionRef.set(store.comparePair, undefined)) },
        )),
      // Pop-out disconnected banner (09-popout-states.png)
      ui.when(isPopout && !popoutTabs.connected && popoutTabs.selectedTabId !== undefined, () => {
        const lastTime = popoutTabs.lastSeen !== undefined
          ? new Date(popoutTabs.lastSeen).toTimeString().slice(0, 8)
          : undefined
        return ui.el(
          "div",
          { class: "lost-banner" },
          ui.el(
            "div",
            { class: "lost-head" },
            svgIcon(ui, "unplug", 15),
            ui.el("span", {}, "App tab went away"),
          ),
          ui.el(
            "div",
            { class: "lost-meta" },
            lastTime !== undefined
              ? `${entries.length} events kept · last at ${lastTime}`
              : `${entries.length} events kept · waiting to reconnect`,
          ),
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
                on: {
                  click: (ev) => {
                    const doc = (ev.currentTarget as HTMLElement).ownerDocument
                    store.controls.recording((json) => {
                      const blob = new Blob([json], { type: "application/json" })
                      const url = URL.createObjectURL(blob)
                      const a = doc.createElement("a")
                      a.href = url
                      a.download = `effect-router-trace-${Date.now()}.json`
                      a.click()
                      URL.revokeObjectURL(url)
                    })
                  },
                },
              },
              svgIcon(ui, "download", 13),
              "Export journal",
            ),
          ),
        )
      }),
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
                style: `--k-dot:${meta.color}`,
                on: { click: () => toggleKind(meta.kind) },
              },
              ui.el("span", {
                class: on ? "swatch" : "swatch off",
                style: on ? `background:${meta.color}` : `border-color:${meta.color}`,
              }),
              Bool.match(isPopout, {
                onTrue: () => ui.fragment(ui.el("span", { class: "dot-lbl" }, meta.label), ui.el("span", { class: "dot-cnt" }, String(count))),
                onFalse: () => "",
              }),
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
                      ui.el(
                        "span",
                        { class: t.pct >= 88 ? "ruler-tick end" : "ruler-tick", style: `left:${t.pct}%` },
                        t.label,
                      )),
                  ),
                ),
                // Span rows
                ...collapsed.spans.map((span) => {
                  const matchEntry =
                    grp.items.find((it) => it.raw === span.raw[0])
                    ?? grp.items.find((it) => it.journalSeq !== undefined && it.journalSeq === span.seq)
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
                        ui.el("span", { class: "ev-stripe", style: `background:${spanColorOf(span)}` }),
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
                                  style: `left:${leftPct}%;width:${widthPct}%;${span.kind === "optimistic" ? "" : `background:${spanColorOf(span)}`}`,
                                },
                                (() => {
                                  const simDelay = span.kind === "load" && span.key
                                    ? (snapshot?.rules ?? [])
                                      .filter((r) => r.enabled && (r.delayMillis ?? 0) > 0 && r.target === "loader" && (r.match === "*" || span.key!.includes(r.match)))
                                      .reduce((sum, r) => sum + (r.delayMillis ?? 0), 0)
                                    : 0
                                  const simPct = simDelay > 0 && span.durationMs > 0
                                    ? Math.min(92, Math.round((Math.min(simDelay, span.durationMs) / span.durationMs) * 100))
                                    : 0
                                  return ui.fragment(
                                    labelInside ? span.barLabel : "",
                                    ui.when(simPct > 0, () =>
                                      ui.el("span", {
                                        class: "span-bar-sim",
                                        style: `width:${simPct}%`,
                                        title: `+${simDelay}ms simulated delay`,
                                      })),
                                  )
                                })(),
                              ),
                              ui.when(!labelInside, () =>
                                ui.el(
                                  "span",
                                  {
                                    class: "span-bar-out",
                                    style: Bool.match(leftPct + widthPct > 82, {
                                      onTrue: () => `right:${Math.max(2, 100 - leftPct + 1.5)}%`,
                                      onFalse: () => `left:${leftPct + widthPct + 1.5}%`,
                                    }),
                                  },
                                  span.barLabel,
                                )),
                            ),
                          onFalse: () =>
                            ui.fragment(
                              ui.el("span", {
                                class: "span-diamond",
                                style: `left:${leftPct}%;background:${spanColorOf(span)}`,
                              }),
                              ui.el(
                                "span",
                                {
                                  class: "span-bar-out",
                                  style: Bool.match(leftPct > 82, {
                                    onTrue: () => `right:${Math.max(2, 100 - leftPct + 2.5)}%`,
                                    onFalse: () => `left:${leftPct + 2.5}%`,
                                  }),
                                },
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
                renderTailBreakdown(ui, rawGroupEvents),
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
      ui.when(!isPopout, () => ScrubberBar(ui, {})),
    )
  },
)
