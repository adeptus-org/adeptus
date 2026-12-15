import { Array as Arr, Boolean as Bool, Effect, Iterable, Match, Option, SubscriptionRef } from "effect"
import { Page } from "@adeptus/core/web"
import { Slider, Toolbar } from "@adeptus/ui"
import { initialConnections } from "../ConnectionSelection"
import { DevtoolsStore } from "../Store"
import type { DevtoolsStoreShape } from "../Store"
import { Timeline, type TimelineEntry, type TimelineShape } from "../Timeline"
import type { BoundedLog } from "../BoundedLog"
import { Overhead } from "../Overhead"
import type { NavGroup } from "../TimelineGroups"
import { isStep, TimelineIndex, type Step } from "../TimelineIndex"
import { htmlElement } from "./DomTargets"
import { svgIcon } from "./Icons"
import type { IconName } from "./Icons"
import { colorOf } from "./TraceColors"

type Group = NavGroup

const stepLabel = (steps: BoundedLog<Step>, travelling: number | undefined) => {
  const active = Option.match(Option.fromUndefinedOr(travelling), {
    onSome: (seq) => Arr.findFirst(steps.newestFirst(), (entry) => entry.journalSeq === seq),
    onNone: () => Option.fromUndefinedOr(steps.at(-1)),
  })
  return Option.match(active, {
    onSome: (entry) => `#${entry.journalSeq} · ${entry.row.title}`,
    onNone: () => "0 events",
  })
}

const controls: ReadonlyArray<{ id: string; title: string; icon: IconName; delta: number }> = [
  { id: "first", title: "First step", icon: "first", delta: -9999 },
  { id: "previous", title: "Previous step", icon: "prev", delta: -1 },
  { id: "next", title: "Next step", icon: "next", delta: 1 },
  { id: "latest", title: "Latest step", icon: "last", delta: 9999 },
]

const toolbar = (
  ui: Page.TemplateUI,
  store: DevtoolsStoreShape,
  timeline: TimelineShape,
  label: string,
  travelling: number | undefined,
  pinned: boolean,
) => {
  const live = Match.value(travelling).pipe(
    Match.when(
      () => pinned,
      () => ({ class: "live-pill past", text: "AT COMMIT" }),
    ),
    Match.when(Match.number, (seq) => ({ class: "live-pill past", text: `AT #${seq}` })),
    Match.orElse(() => ({ class: "live-pill", text: "LIVE" })),
  )
  const hints = Bool.match(store.mode === "popout", {
    onTrue: () => "←/→ step · ⌘-click compare A/B · Esc live",
    onFalse: () => "←/→ step · Esc live",
  })
  return Toolbar.Root(
    ui,
    timeline.scrubToolbar,
    { attrs: { class: "scrub-top", "aria-label": "Time-travel controls" } },
    ...controls.map(({ id, title, icon, delta }) =>
      Toolbar.Button(
        ui,
        timeline.scrubToolbar,
        {
          slotProps: { id },
          attrs: { class: "icon-btn", title, on: { click: () => timeline.stepTravel(delta) } },
        },
        svgIcon(ui, icon, 13),
      ),
    ),
    ui.el("span", { class: "scrub-info" }, label),
    ui.el("span", { class: "scrub-hints" }, hints),
    Toolbar.Button(
      ui,
      timeline.scrubToolbar,
      {
        slotProps: { id: "live" },
        attrs: {
          class: live.class,
          on: {
            click: () =>
              Bool.match(pinned, {
                onTrue: () => SubscriptionRef.set(store.connections, initialConnections),
                onFalse: () => timeline.travelTo(undefined),
              }),
          },
        },
      },
      ui.el("span", { class: "dot", "aria-hidden": "true" }),
      live.text,
    ),
  )
}

const barHeight = Match.type<TimelineEntry>().pipe(
  Match.when({ boundary: true }, () => 12),
  Match.when({ row: { kind: Match.is("load", "action") } }, () => 10),
  Match.orElse(() => 7),
)

const miniBar = (
  ui: Page.TemplateUI,
  timeline: TimelineShape,
  entry: TimelineEntry,
  travelling: number | undefined,
) => {
  const seq = Option.fromUndefinedOr(entry.journalSeq)
  return ui.el("span", {
    class: ["mini-bar", travelling !== undefined && entry.journalSeq === travelling && "here"]
      .filter(Boolean)
      .join(" "),
    title: Option.match(seq, {
      onSome: (id) => `#${id} ${entry.row.title}`,
      onNone: () => entry.row.title,
    }),
    style: `height:${barHeight(entry)}px;background:${colorOf(entry.row.kind)}`,
    on: {
      click: (ev) => {
        ev.stopPropagation()
        return Option.match(seq, { onSome: timeline.travelTo, onNone: () => Effect.void })
      },
    },
  })
}

const miniNav = (
  ui: Page.TemplateUI,
  timeline: TimelineShape,
  group: Group,
  latest: boolean,
  travelling: number | undefined,
  compare: readonly [string, string] | undefined,
) => {
  const steps = group.items.filter(isStep)
  const active = Option.match(Option.fromUndefinedOr(travelling), {
    onSome: (seq) => steps.some((entry) => entry.journalSeq === seq),
    onNone: () => latest,
  })
  const isA = compare?.[0] === group.id
  const isB = !isA && compare?.[1] === group.id
  const classes = ["mini-nav", group.outcome === "bad" && "failed", active && "active", isA && "cmp-a", isB && "cmp-b"]
  const toggleCompare = (ev: Event) => {
    ev.preventDefault()
    return timeline.toggleCompareGroup(group.id)
  }
  const travel = () =>
    Option.match(Arr.last(steps), {
      onSome: ({ journalSeq }) =>
        Bool.match(latest && travelling !== undefined, {
          onTrue: () => timeline.travelTo(undefined),
          onFalse: () => timeline.travelTo(journalSeq),
        }),
      onNone: () => Effect.void,
    })
  return ui.el(
    "button",
    {
      type: "button",
      class: classes.filter(Boolean).join(" "),
      title: `${group.verb} ${group.href} (${group.items.length} events · ⌘-click to compare)`,
      "aria-pressed": isA || isB,
      "aria-keyshortcuts": "Meta+Enter Control+Enter",
      on: {
        click: (ev) =>
          Bool.match(ev.metaKey || ev.ctrlKey, {
            onTrue: () => toggleCompare(ev),
            onFalse: travel,
          }),
        keydown: (ev) =>
          Bool.match(ev.key === "Enter" && (ev.metaKey || ev.ctrlKey), {
            onTrue: () => toggleCompare(ev),
            onFalse: () => Effect.void,
          }),
      },
    },
    ui.el(
      "span",
      { class: "mini-href" },
      ui.when(isA, () => ui.el("span", { class: "cmp-badge a" }, "A")),
      ui.when(isB, () => ui.el("span", { class: "cmp-badge b" }, "B")),
      group.href,
    ),
    ui.el(
      "span",
      { class: "mini-bars" },
      ...group.items.slice(0, 28).map((entry) => miniBar(ui, timeline, entry, travelling)),
    ),
  )
}

const startScrubbing = (event: PointerEvent) => {
  const sheet = htmlElement(event.currentTarget)?.closest(".sheet")
  sheet?.classList.add("scrubbing")
  const release = () => {
    sheet?.classList.remove("scrubbing")
    window.removeEventListener("pointerup", release)
    window.removeEventListener("pointercancel", release)
  }
  window.addEventListener("pointerup", release, { once: true })
  window.addEventListener("pointercancel", release, { once: true })
}

const stepStrip = (
  ui: Page.TemplateUI,
  timeline: TimelineShape,
  steps: BoundedLog<Step>,
  travelling: number | undefined,
) =>
  ui.fragment(
    ui.when(steps.size > 1, () =>
      Slider.Root(
        ui,
        timeline.scrubSlider,
        { attrs: { class: "ui-scrub-slider", on: { pointerdown: startScrubbing } } },
        Slider.Control(
          ui,
          timeline.scrubSlider,
          { attrs: { class: "ui-scrub-control" } },
          Slider.Track(
            ui,
            timeline.scrubSlider,
            { attrs: { class: "ui-scrub-track" } },
            Slider.Indicator(ui, timeline.scrubSlider, { attrs: { class: "ui-scrub-ind" } }),
            Slider.Thumb(ui, timeline.scrubSlider, {
              ariaLabel: "Time-travel step",
              attrs: { class: "ui-scrub-thumb" },
            }),
          ),
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "tick-strip" },
      ...steps.latest(80).map((entry) =>
        ui.el("button", {
          class: ["tick", entry.boundary && "boundary", entry.journalSeq === travelling && "active"]
            .filter(Boolean)
            .join(" "),
          type: "button",
          title: `#${entry.journalSeq} ${entry.row.title}`,
          style: `background:${colorOf(entry.row.kind)};border:0;padding:0;cursor:pointer`,
          on: { click: () => timeline.travelTo(entry.journalSeq) },
        }),
      ),
    ),
  )

export const ScrubberBar = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline, index: TimelineIndex, overhead: Overhead },
    follows: ({ store, timeline, index }) => ({
      recording: index.state,
      travelling: timeline.travelling,
      comparePair: timeline.comparePair,
      tab: store.mainTabs.tick,
      connections: store.connections,
    }),
  },
  (_props: {}, { store, timeline, overhead }, ui, { recording, travelling, comparePair, connections }) => {
    overhead.redrawing()
    const { steps, rows } = recording
    const inConnections = store.mainTabs.instance.api.getValue() === "connections"
    const commit = Option.getOrUndefined(Option.filter(Option.fromUndefinedOr(connections.commit), () => inConnections))
    const position = commit?.journalSeq ?? travelling
    const label = Bool.match(inConnections && steps.size === 0 && rows.size > 0, {
      onTrue: () => "Retained history",
      onFalse: () => stepLabel(steps, position),
    })
    const popout = store.mode === "popout"
    return ui.el(
      "footer",
      { class: Bool.match(popout, { onTrue: () => "scrubber popout-footer", onFalse: () => "scrubber" }) },
      toolbar(ui, store, timeline, label, travelling, commit !== undefined),
      Bool.match(popout && rows.size > 0, {
        onTrue: () => {
          const groups = Array.from(
            Iterable.take(
              Iterable.filter(recording.groups.newestFirst(), (group) => !group.independent),
              12,
            ),
          ).reverse()
          return ui.el(
            "div",
            { class: "nav-minimap", role: "group", "aria-label": "Navigation minimap" },
            ...groups.map((group, index) =>
              miniNav(ui, timeline, group, index === groups.length - 1, position, comparePair),
            ),
          )
        },
        onFalse: () => stepStrip(ui, timeline, steps, position),
      }),
    )
  },
)
