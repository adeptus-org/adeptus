import { Array as Arr, Boolean as Bool, Match, Option, type Effect } from "effect"
import { Page } from "@adeptus/core/web"
import type { TemplateUI } from "@adeptus/core/renderer/template"
import { stateAtCommit, type Commit, type Connection, type ConnectionModel } from "../Connections"
import { DevtoolsStore } from "../Store"
import { percentage, rulerTicks, spanPosition } from "../TimelineTiming"
import { channelIcon, channelLabel, durationLabel, offsetLabel, protocolName, stateLabel } from "./ConnectionLabels"
import { svgIcon } from "./Icons"

interface HistoryProps {
  readonly model: ConnectionModel
  readonly selectedCommit: Commit | undefined
  readonly onCommit: (commit: Commit) => Effect.Effect<void>
  readonly onNavigation: (commit: Commit) => Effect.Effect<void>
}

const commitState = Match.type<ReturnType<typeof stateAtCommit>>().pipe(
  Match.when("not-started", () => "Not started"),
  Match.orElse(stateLabel),
)

const navigationLabel = (commit: Commit) => `#${commit.navigation} ${commit.href ?? "—"}`
const duration = (commit: Commit) =>
  Option.match(Option.fromUndefinedOr(commit.durationMs), {
    onNone: () => "—",
    onSome: durationLabel,
  })

const openSummary = (channels: ReadonlyArray<Connection>, commit: Commit) => {
  const states = channels.map((channel) => stateAtCommit(channel, commit))
  const open = states.filter((state) => state === "open").length
  const label = Arr.match(states, {
    onEmpty: () => "No channels recorded at commit",
    onNonEmpty: ([first, ...others]) =>
      Match.value(others.length + 1).pipe(
        Match.when(1, () => `${commitState(first)} at commit`),
        Match.when(
          (count) => count === 2 && open === 2,
          () => "Both channels open at commit",
        ),
        Match.orElse((count) => `${open} of ${count} confirmed open at commit`),
      ),
  })
  return { label, allOpen: open > 0 && open === states.length }
}

const commitAction = (props: HistoryProps, commit: Commit) => ({
  type: "button",
  title: `Inspect channels at commit ${navigationLabel(commit)}`,
  "aria-pressed": String(props.selectedCommit?.key === commit.key),
  on: { click: () => props.onCommit(commit) },
})

const navigationLink = (ui: TemplateUI, props: HistoryProps, commit: Commit, label: string) =>
  ui.el(
    "button",
    {
      class: "ch-link",
      type: "button",
      title: `Open Navigation ${navigationLabel(commit)}`,
      on: { click: () => props.onNavigation(commit) },
    },
    label,
    svgIcon(ui, "popout", 12),
  )

// All channels share one journal clock. A retry span is only drawn when its
// preceding close was observed. Message windows mark reports, never idle time.
const timeAxis = ({ startAt, endAt }: ConnectionModel) => {
  const scale = Math.max(0, endAt - startAt)
  return {
    scale,
    position: (at: number) => percentage(at - startAt, scale),
    span: (at: number, ms: number) => {
      const { left, width } = spanPosition(at - startAt, ms, scale)
      return `left:${left}%;width:${width}%`
    },
  }
}

const channelLane = (ui: TemplateUI, channel: Connection, model: ConnectionModel) => {
  const { span, position } = timeAxis(model)
  return ui.el(
    "div",
    { class: "ch-lane", key: channel.key, "data-transport": channel.transport },
    ui.el(
      "div",
      { class: "ch-channel", title: `${channelLabel(channel)} · ${channel.route} · scope #${channel.scopeId}` },
      svgIcon(ui, channelIcon(channel), 16),
      ui.el("strong", {}, protocolName(channel)),
      ui.el("span", { class: "mono" }, `#${channel.channelId}`),
    ),
    ui.el(
      "div",
      { class: "ch-track" },
      ...channel.attempts.map((attempt, index) => {
        const retry = Option.zipWith(
          Option.fromUndefinedOr(attempt.startAt),
          Option.fromUndefinedOr(attempt.retryMs),
          (start, ms) => ({ start, ms }),
        )
        return ui.fragment(
          ui.option(retry, ({ start, ms }) =>
            ui.el(
              "span",
              { class: "ch-retry", style: span(start - ms, ms), title: `${durationLabel(ms)} from close to retry` },
              ui.el("span", {}, durationLabel(ms)),
            ),
          ),
          ui.option(Option.fromUndefinedOr(attempt.openAt), (start) => {
            const active = index === channel.attempts.length - 1 && attempt.state === "open"
            const end = attempt.closeAt ?? Bool.match(active, { onTrue: () => model.endAt, onFalse: () => start })
            return ui.el("span", {
              class: "ch-open",
              style: span(start, end - start),
              "data-active": String(active),
              "data-closed": String(attempt.closeAt !== undefined),
              title: `Attempt ${attempt.attempt} opened at ${offsetLabel(start - model.startAt)}`,
            })
          }),
          ...attempt.windows.map((window) =>
            ui.el("span", {
              class: "ch-window",
              key: window.key,
              style: `left:${position(window.at)}%`,
              "data-replayed": String((window.replayed ?? 0) > 0),
              title: `${offsetLabel(window.at - model.startAt)} · ${window.messages ?? "—"} received`,
            }),
          ),
        )
      }),
    ),
  )
}

const chart = (ui: TemplateUI, props: HistoryProps) => {
  const { model } = props
  const { scale, position } = timeAxis(model)
  const firstRecord = model.records[0]?.index ?? 0
  const commits = model.commits.filter((commit) => commit.index >= firstRecord)
  return ui.el(
    "div",
    { class: "ch-plot" },
    ui.el("div", { class: "ch-axis" }, "Elapsed"),
    ui.el("div", { class: "ch-nav" }, svgIcon(ui, "navigate", 12), "Navigation"),
    ui.el(
      "div",
      { class: "ch-grid" },
      ...rulerTicks(scale)
        .filter((tick) => tick.pct < 83)
        .map(({ ms, pct }) =>
          ui.el("span", { class: "ch-tick", style: `left:${pct}%` }, ui.el("span", {}, `${ms / 1000} s`)),
        ),
      ui.el("span", { class: "ch-end" }, offsetLabel(scale)),
      ...commits.map((commit, i) => {
        const left = position(commit.at)
        const next = commits[i + 1]
        const space = position(next?.at ?? model.endAt) - left
        return ui.el(
          "span",
          { class: "ch-marker", key: commit.key, style: `left:${left}%;width:${Math.max(0, space)}%` },
          ui.el(
            "button",
            {
              class: "ch-anchor",
              ...commitAction(props, commit),
              "aria-label": `Inspect channels at commit ${navigationLabel(commit)}`,
            },
            `#${commit.navigation}`,
          ),
        )
      }),
    ),
    ...model.channels.map((channel) => channelLane(ui, channel, model)),
  )
}

// Avoid a quadratic DOM when repeated remounts meet long navigation histories.
// Every commit remains selectable, with its full channel details in the inspector.
const maxStateCells = 5_000

const commitTable = (ui: TemplateUI, props: HistoryProps, current: Commit) => {
  const { model, selectedCommit } = props
  const compact = model.channels.length * model.commits.length > maxStateCells
  const columns = Bool.match(compact, { onTrue: () => [], onFalse: () => model.channels })
  return ui.el(
    "section",
    { class: "ch-commits" },
    ui.el(
      "div",
      { class: "ch-heading" },
      ui.el("strong", {}, "Open at commit"),
      navigationLink(ui, props, current, "Open Navigation"),
    ),
    ui.when(compact, () =>
      ui.el(
        "div",
        { class: "ch-note" },
        "Select a commit to inspect its channels, or filter by channel to compare across commits.",
      ),
    ),
    ui.el(
      "div",
      { class: "ch-scroll" },
      ui.el(
        "table",
        { "aria-label": "Channel state at each navigation commit" },
        ui.el(
          "thead",
          {},
          ui.el(
            "tr",
            {},
            ...["Navigation", "Commit", "Duration", ...columns.map(channelLabel)].map((label) =>
              ui.el("th", { scope: "col" }, label),
            ),
          ),
        ),
        ui.el(
          "tbody",
          {},
          ...model.commits.map((commit) =>
            ui.el(
              "tr",
              { key: commit.key, "data-selected": String(selectedCommit?.key === commit.key) },
              ui.el(
                "th",
                { scope: "row" },
                ui.el(
                  "button",
                  { class: "ch-route", ...commitAction(props, commit) },
                  ui.el("span", {}, `#${commit.navigation}`),
                  ui.el("span", { class: "ch-href" }, commit.href ?? "—"),
                  svgIcon(ui, "popout", 12),
                ),
              ),
              ui.el("td", {}, offsetLabel(commit.at - model.startAt)),
              ui.el("td", {}, duration(commit)),
              ...columns.map((channel) => {
                const state = stateAtCommit(channel, commit)
                return ui.el("td", { key: channel.key, "data-state": state }, commitState(state))
              }),
            ),
          ),
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "ch-note" },
      svgIcon(ui, "clock"),
      "Navigation duration runs from start to commit. Connection time is measured separately.",
    ),
  )
}

const commitReference = (ui: TemplateUI, props: HistoryProps, commit: Commit) => {
  const { label, allOpen } = openSummary(props.model.channels, commit)
  return ui.el(
    "div",
    { class: "ch-reference", "data-selected": String(props.selectedCommit?.key === commit.key) },
    ui.el(
      "button",
      { class: "ch-route", ...commitAction(props, commit) },
      svgIcon(ui, "navigate"),
      ui.el("span", {}, `#${commit.navigation}`),
      ui.el("span", { class: "ch-href" }, commit.href ?? "—"),
      ui.option(Option.fromUndefinedOr(commit.durationMs), (ms) =>
        ui.el("span", { class: "ch-duration" }, `Committed in ${durationLabel(ms)}`),
      ),
      ui.el("span", { class: "ch-status", "data-open": String(allOpen) }, label),
    ),
    navigationLink(ui, props, commit, "Navigation"),
  )
}

export const ConnectionHistory = Page.component(
  { uses: { store: DevtoolsStore } },
  (props: HistoryProps, { store }, ui) => {
    const { model, selectedCommit } = props
    const current = Option.orElse(Option.fromUndefinedOr(selectedCommit), () => Arr.last(model.commits))
    const dock = store.mode === "docked"
    return ui.el(
      "section",
      { class: "ch-history", "data-mode": store.mode, "aria-label": "Channel history" },
      ui.el(
        "div",
        { class: "ch-chart" },
        ui.el(
          "div",
          { class: "ch-heading" },
          ui.el("strong", {}, "Channel history"),
          ui.el(
            "div",
            { class: "ch-legend" },
            ...["Open", "Activity window", "Closed to retry", "Commit"].map((label) => ui.el("span", {}, label)),
          ),
        ),
        chart(ui, props),
        ui.when(!dock, () =>
          ui.el(
            "div",
            { class: "ch-note" },
            svgIcon(ui, "clock"),
            Option.match(Option.fromUndefinedOr(selectedCommit), {
              onSome: (commit) => `${openSummary(model.channels, commit).label} #${commit.navigation}.`,
              onNone: () => "Long waits show time between attempts. Only a reported gap identifies missing sequences.",
            }),
            ui.when(selectedCommit === undefined, () =>
              ui.option(current, (commit) =>
                ui.el(
                  "button",
                  { class: "ch-link", type: "button", on: { click: () => props.onCommit(commit) } },
                  `Jump to #${commit.navigation}`,
                  svgIcon(ui, "popout", 12),
                ),
              ),
            ),
          ),
        ),
      ),
      ui.option(current, (commit) =>
        Bool.match(dock, {
          onTrue: () => commitReference(ui, props, commit),
          onFalse: () => commitTable(ui, props, commit),
        }),
      ),
    )
  },
)
