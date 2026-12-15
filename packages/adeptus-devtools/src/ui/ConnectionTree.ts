import { Boolean as Bool, Match, Option, type Effect } from "effect"
import { constVoid } from "effect/Function"
import type { TemplateUI } from "@adeptus/core/renderer/template"
import type { Attempt, Connection, TransportRecord } from "../Connections"
import type { ChannelSlice, ConnectionView } from "../ConnectionSelection"
import { activityRows } from "./ConnectionActivity"
import { channelIcon, channelLabel, durationLabel, protocolName, stateLabel } from "./ConnectionLabels"
import { htmlElement } from "./DomTargets"
import { svgIcon } from "./Icons"

interface Actions {
  readonly toggle: (key: string) => Effect.Effect<void>
  readonly channel: (channel: Connection) => Effect.Effect<void>
  readonly attempt: (channel: Connection, attempt: Attempt) => Effect.Effect<void>
  readonly select: (record: TransportRecord) => Effect.Effect<void>
  readonly clear: () => Effect.Effect<void>
}

const move = (e: KeyboardEvent) => {
  const root = htmlElement(e.currentTarget)
  const rows = Array.from(root?.querySelectorAll<HTMLButtonElement>(".cx-row") ?? [])
  const index = rows.findIndex((r) => r === e.target)
  const row = rows[index]
  const go = (target: HTMLElement | undefined) => {
    e.preventDefault()
    target?.focus()
  }
  if (!row || e.altKey || e.ctrlKey || e.metaKey) return
  const toggle = () => {
    e.preventDefault()
    row.click()
  }
  Match.value(e.key).pipe(
    Match.when("ArrowUp", () => go(rows[index - 1])),
    Match.when("ArrowDown", () => go(rows[index + 1])),
    Match.when("Home", () => go(rows[0])),
    Match.when("End", () => go(rows.at(-1))),
    Match.when("ArrowRight", () =>
      Bool.match(row.getAttribute("aria-expanded") === "false", {
        onTrue: toggle,
        onFalse: () => go(rows[index + 1]),
      }),
    ),
    Match.when("ArrowLeft", () =>
      Bool.match(row.getAttribute("aria-expanded") === "true", {
        onTrue: toggle,
        onFalse: () =>
          go(rows.slice(0, index).findLast((r) => Number(r.dataset.depth) < Number(row.dataset.depth ?? 3))),
      }),
    ),
    Match.orElse(constVoid),
  )
}

const count = (n: number, unit: string) =>
  `${n} ${unit}${Bool.match(n === 1, { onTrue: () => "", onFalse: () => "s" })}`
const value = (n: number | undefined) => String(n ?? "—")
const state = (ui: TemplateUI, c: Connection | Attempt) =>
  ui.el("span", { class: "cx-state", "data-state": c.state }, stateLabel(c.state))
const name = (ui: TemplateUI, c: Connection) =>
  ui.el(
    "span",
    { class: "cx-id", "data-transport": c.transport },
    svgIcon(ui, channelIcon(c), 16),
    ui.el("strong", {}, protocolName(c)),
    ui.el("b", {}, `#${c.channelId}`),
  )
const gap = (ui: TemplateUI, n: number | undefined) =>
  ui.option(Option.fromUndefinedOr(n), (n) => ui.el("span", { class: "cx-gap" }, `${n} missing`))
const replay = (ui: TemplateUI, n: number | undefined) =>
  ui.option(Option.fromUndefinedOr(n), (n) => ui.el("span", { class: "cx-replay" }, `${n} replayed`))

const compact = (ui: TemplateUI, s: ChannelSlice) => {
  const c = s.channel
  const filtered = s.windows.length !== c.windows.length && s.messages !== undefined
  return ui.fragment(
    state(ui, c),
    ui.el("span", { class: "cx-spacer" }),
    ui.el(
      "span",
      {},
      Option.match(Option.fromUndefinedOr(c.reconnects), {
        onNone: () => "Partial history",
        onSome: (n) => count(n, "reconnect"),
      }),
    ),
    ui.el(
      "strong",
      { class: "cx-total" },
      ui.when(filtered, () => ui.text(`${s.messages} of `)),
      `${value(c.messages)} ${Bool.match(c.partial, { onTrue: () => "retained", onFalse: () => "received" })}`,
    ),
    ui.el(
      "span",
      {},
      ui.when(filtered, () => ui.text(`${s.windows.length} of `)),
      Bool.match(c.windows.length === 0, {
        onTrue: () => "Windows —",
        onFalse: () => count(c.windows.length, "window"),
      }),
    ),
    replay(ui, c.replayed),
    gap(ui, c.missing),
  )
}

const summary = (ui: TemplateUI, c: Connection) =>
  ui.fragment(
    state(ui, c),
    ui.el("span", {}, value(c.reconnects)),
    ui.el("strong", {}, value(c.messages)),
    ui.el(
      "span",
      { class: c.replayed !== undefined && "cx-replay" },
      Option.match(Option.fromUndefinedOr(c.replayed), {
        onNone: () => "—",
        onSome: (n) => `${n} of ${value(c.messages)}`,
      }),
    ),
    ui.el("span", { class: c.missing !== undefined && "cx-gap" }, value(c.missing)),
    ui.el("span", {}, c.windows.length || "—"),
  )

const attemptRows = (ui: TemplateUI, view: ConnectionView, slice: ChannelSlice, actions: Actions) =>
  slice.attempts.map(({ attempt: a, records }) => {
    const expanded = view.expanded(a.key)
    return ui.el(
      "div",
      { key: a.key, class: "cx-attempt" },
      ui.el(
        "button",
        {
          type: "button",
          class: "cx-row cx-summary",
          "data-depth": 2,
          "aria-expanded": String(expanded),
          on: { click: () => actions.attempt(slice.channel, a) },
        },
        svgIcon(ui, "forward"),
        ui.el("strong", {}, `Attempt ${a.attempt}`),
        ui.el("span", { class: "cx-total" }, `${value(a.messages)} received`),
        ui.when(a.windows.length > 0, () => ui.el("span", {}, count(a.windows.length, "window"))),
        replay(ui, a.replayed),
        gap(ui, a.missing),
        ui.el("span", { class: "cx-spacer" }),
        state(ui, a),
        ui.option(Option.fromUndefinedOr(a.openMs), (ms) =>
          ui.el("span", { class: "mono" }, `${durationLabel(ms)} open`),
        ),
      ),
      ui.when(expanded, () => activityRows(ui, view.model, a, records, view.record, actions.select)),
    )
  })

const totals = (ui: TemplateUI, s: ChannelSlice, actions: Actions) =>
  ui.el(
    "div",
    { class: "cx-note cx-filtered" },
    svgIcon(ui, "search"),
    "Showing",
    ui.el("strong", {}, value(s.messages)),
    "of",
    ui.el("strong", {}, value(s.channel.messages)),
    Bool.match(s.channel.partial, { onTrue: () => "retained messages", onFalse: () => "channel messages" }),
    ui.el("span", { class: "cx-total" }, `${s.windows.length} of ${count(s.channel.windows.length, "window")}`),
    ui.el("button", { type: "button", on: { click: actions.clear } }, "Clear filters", svgIcon(ui, "close", 12)),
  )

export const connectionTree = (ui: TemplateUI, view: ConnectionView, actions: Actions, dock: boolean) =>
  ui.el(
    "div",
    { class: "cx-tree", role: "group", "aria-label": "Connections by mount", on: { keydown: move } },
    ...view.mounts.map((mount) => {
      const { mountKey, scopeId, route, origin } = mount[0].channel
      const compactRows = mount.some((s) => view.expanded(s.channel.key) || s.records.length < s.channel.records.length)
      const closed = mount.filter((s) => s.channel.state === "closed").length
      const open = mount.filter((s) => s.channel.state === "open").length
      const matched = mount.reduce((n, s) => n + s.records.length, 0)
      const folded = !view.mountOpen(mountKey)
      const prior = view.laterMounts.has(mountKey)
      const subtitle = Match.value(view.selectedCommit).pipe(
        Match.when(
          (c) => c !== undefined,
          (c) => `${open} open at commit #${c.navigation}`,
        ),
        Match.when(
          () => !compactRows && closed + open === mount.length,
          () => `${closed} closed  ·  ${open} open`,
        ),
        Match.orElse(() => `${count(mount.length, "channel")}  ·  ${count(matched, "matching record")}`),
      )
      return ui.el(
        "section",
        { key: mountKey, class: "cx-mount" },
        ui.el(
          "button",
          {
            type: "button",
            class: "cx-row cx-owner",
            "data-depth": 0,
            "aria-expanded": String(!folded),
            on: { click: () => actions.toggle(mountKey) },
          },
          svgIcon(ui, "forward"),
          svgIcon(ui, "layers", 16),
          ui.el("strong", { title: route }, route),
          ui.el("span", { class: "cx-scope" }, `scope #${scopeId}`),
          ui.when(origin === "server", () => ui.text("SSR")),
          ui.when(prior, () => ui.el("span", { class: "cx-new-mount" }, "Later mount")),
          ui.el("span", { class: "cx-spacer" }),
          subtitle,
        ),
        ui.when(!folded, () =>
          ui.fragment(
            ui.when(!compactRows, () =>
              ui.el(
                "div",
                { class: "cx-grid cx-heading" },
                ...["Channel", "State", "Reconnects", "Received", "Replayed", "Missing", "Windows"].map((s) =>
                  ui.el("span", {}, s),
                ),
              ),
            ),
            ...mount.map((s) => {
              const c = s.channel
              const selected = view.selected === s && !view.selectedCommit
              const expanded = view.expanded(c.key)
              return ui.el(
                "div",
                { class: "cx-channel", key: c.key },
                ui.el(
                  "button",
                  {
                    type: "button",
                    "data-depth": 1,
                    "data-channel": c.key,
                    class: Bool.match(compactRows, {
                      onTrue: () => "cx-row cx-summary",
                      onFalse: () => "cx-row cx-grid",
                    }),
                    "aria-expanded": String(expanded),
                    "aria-pressed": String(selected && !view.record),
                    title: `${channelLabel(c)} · ${route} · scope #${scopeId}`,
                    on: { click: () => actions.channel(c) },
                  },
                  ui.el("span", { class: "cx-channel-name" }, svgIcon(ui, "forward"), name(ui, c)),
                  Bool.match(compactRows, { onTrue: () => compact(ui, s), onFalse: () => summary(ui, c) }),
                ),
                ui.when(expanded, () =>
                  ui.fragment(
                    ui.when(!dock && s.messages !== undefined && s.windows.length !== c.windows.length, () =>
                      totals(ui, s, actions),
                    ),
                    ...attemptRows(ui, view, s, actions),
                  ),
                ),
              )
            }),
          ),
        ),
      )
    }),
  )
