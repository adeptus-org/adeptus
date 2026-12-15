import { Page } from "@adeptus/core/web"
import { Array as Arr, Boolean as Bool, Effect, Match, Option, SubscriptionRef } from "effect"
import { constVoid } from "effect/Function"
import { connectionKey, type Attempt, type Connection, type TransportRecord } from "../Connections"
import {
  connectionView,
  initialConnections,
  openNavigation,
  selectRecord,
  type ConnectionSelection,
  type ConnectionView,
} from "../ConnectionSelection"
import { DevtoolsStore } from "../Store"
import { Timeline } from "../Timeline"
import { channelActivity } from "./ConnectionActivity"
import { ConnectionHistory } from "./ConnectionHistory"
import { ConnectionInspector } from "./ConnectionInspector"
import { channelLabel } from "./ConnectionLabels"
import { connectionTree } from "./ConnectionTree"
import { isSelect, isInput } from "./DomTargets"
import { svgIcon } from "./Icons"
import { ScrubberBar } from "./ScrubberBar"

type Patch = (patch: Partial<ConnectionSelection>) => Effect.Effect<void>

const filterTools = (ui: Page.TemplateUI, view: ConnectionView, selection: ConnectionSelection, patch: Patch) => {
  const { model, visible, expanded } = view
  const filter: Patch = (next) =>
    patch({
      ...next,
      expanded: new Set(),
      collapsed: new Set(),
      record: undefined,
      selected: undefined,
      expandMatches: !!(next.query ?? selection.query).trim() || !!(next.channel ?? selection.channel),
    })
  const opened = visible.some((s) => expanded(s.channel.key))
  const label = Bool.match(opened, { onTrue: () => "Collapse all", onFalse: () => "Expand all" })
  const select = (label: string, field: "channel" | "status", rows: ReadonlyArray<[string, string]>) =>
    ui.el(
      "select",
      {
        "aria-label": label,
        on: {
          change: (e) =>
            Option.match(Option.liftPredicate(e.currentTarget, isSelect), {
              onNone: () => Effect.void,
              onSome: (select) => filter({ [field]: select.value }),
            }),
        },
      },
      ...rows.map(([key, text]) =>
        ui.el("option", { key, value: key, selected: key === (selection[field] ?? "") }, text),
      ),
    )

  return ui.el(
    "div",
    { class: "cx-tools" },
    ui.el(
      "label",
      { class: "cx-live" },
      ui.el("span", { "aria-hidden": "true" }),
      select("Live records", "status", [
        ["all", `Live  ${model.records.length} records`],
        ["open", "Open channels"],
        ["closed", "Closed channels"],
        ["reconnecting", "Reconnecting"],
        ["gaps", "With gaps"],
      ]),
    ),
    ui.el(
      "label",
      { class: "cx-choose" },
      svgIcon(ui, "connections"),
      select("Filter by channel", "channel", [
        ["", "All channels"],
        ...model.channels.map((c): [string, string] => [
          c.key,
          `${channelLabel(c)} · ${c.route} · scope #${c.scopeId}`,
        ]),
      ]),
    ),
    ui.el(
      "label",
      { class: "cx-search" },
      svgIcon(ui, "search", 15),
      ui.el("input", {
        value: selection.query,
        "aria-label": "Filter connections",
        placeholder: "Filter by route, scope, attempt or phase",
        on: {
          input: (e) =>
            Option.match(Option.liftPredicate(e.currentTarget, isInput), {
              onNone: () => Effect.void,
              onSome: (input) => filter({ query: input.value }),
            }),
        },
      }),
      ui.when(selection.query.length > 0, () =>
        ui.el(
          "button",
          {
            type: "button",
            "aria-label": "Clear connection search",
            on: { click: () => filter({ query: "" }) },
          },
          svgIcon(ui, "close", 13),
        ),
      ),
    ),
    ui.el(
      "button",
      {
        class: "cx-fold",
        type: "button",
        "aria-label": label,
        on: {
          click: () => patch({ expanded: new Set(), collapsed: new Set(), expandMatches: !opened, record: undefined }),
        },
      },
      svgIcon(ui, Bool.match(opened, { onTrue: () => "fold", onFalse: () => "unfold" })),
      label,
    ),
  )
}

const withKey = (keys: ReadonlySet<string>, key: string, add: boolean) => {
  const next = new Set(keys)
  if (add) next.add(key)
  else next.delete(key)
  return next
}

export const ConnectionsView = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline },
    follows: ({ store, timeline }) => ({ entries: timeline.entries, selection: store.connections }),
  },
  (_props: {}, { store, timeline }, ui, { entries, selection }) => {
    const dock = store.mode === "docked"
    const view = connectionView(entries.items, selection)
    const { model, selected, record, selectedCommit, visible } = view
    const channel = selected?.channel
    const patch: Patch = (update) => SubscriptionRef.update(store.connections, (current) => ({ ...current, ...update }))
    const clear = () => SubscriptionRef.set(store.connections, { ...initialConnections, commit: selection.commit })
    const live = () => SubscriptionRef.set(store.connections, initialConnections)
    const fold = (key: string) => ({
      collapsed: withKey(selection.collapsed, key, view.expanded(key)),
      expanded: withKey(selection.expanded, key, !view.expanded(key)),
    })
    const choose = (c: Connection) => patch({ ...fold(c.key), selected: c.key, record: undefined })
    const attempt = (c: Connection, a: Attempt) => patch({ ...fold(a.key), selected: c.key, record: undefined })
    const select = (r: TransportRecord) =>
      patch({
        record: r.entry,
        selected: connectionKey(r),
        // Keep the other channels' matching totals visible in the short drawer.
        ...(dock && selection.expandMatches && { expandMatches: false, ...selectRecord(r.entry) }),
      })
    const reveal = (r: TransportRecord) => {
      const visible = selected?.records.includes(r)
      return patch({
        ...(!visible && { query: "" }),
        ...selectRecord(r.entry),
        channel: connectionKey(r),
        collapsed: new Set(),
        expandMatches: false,
      })
    }
    const toggle = (key: string) => patch({ collapsed: withKey(selection.collapsed, key, view.mountOpen(key)) })
    const matches = visible.map((s) => s.channel)
    const detail = selected && view.expanded(selected.channel.key) && view.mountOpen(selected.channel.mountKey)
    const filtered = !!selection.query || !!selection.channel || selection.status !== "all"
    const atCommit = selection.commit !== undefined
    const escape = (event: KeyboardEvent) =>
      Match.value(event.key).pipe(
        Match.when(
          () => event.key === "Escape" && (filtered || atCommit || !!record),
          () => {
            event.preventDefault()
            return Bool.match(filtered, { onTrue: clear, onFalse: live })
          },
        ),
        Match.orElse(constVoid),
      )
    return ui.el(
      "div",
      { class: "cx-root", "data-mode": store.mode, on: { keydown: escape } },
      ui.el(
        "div",
        { class: "cx-workspace" },
        ui.el(
          "main",
          { class: "cx-main" },
          filterTools(ui, view, selection, patch),
          ui.when(atCommit && (!selectedCommit || !!selection.selected), () =>
            ui.el(
              "div",
              { class: "cx-notice" },
              Option.match(Option.fromUndefinedOr(selectedCommit), {
                onSome: (c) => `At commit #${c.navigation}`,
                onNone: () => "This commit is no longer retained.",
              }),
              ui.el("button", { type: "button", on: { click: live } }, "Return to live"),
            ),
          ),
          ui.when(
            matches.some((c) => c.partial),
            () =>
              ui.el(
                "div",
                { class: "cx-notice" },
                svgIcon(ui, "history"),
                ui.el("strong", {}, "Partial history"),
                "Some earlier records are unavailable. Counts cover retained activity only.",
              ),
          ),
          ui.el(
            "div",
            { class: "cx-scroll" },
            ui.when(visible.length === 0, () =>
              ui.el(
                "div",
                { class: "cx-empty" },
                svgIcon(ui, "connections", 24),
                ui.el(
                  "strong",
                  {},
                  Match.value(true).pipe(
                    Match.when(
                      () => filtered,
                      () => "No matching channels",
                    ),
                    Match.when(
                      () => atCommit,
                      () => "No connections recorded by this commit",
                    ),
                    Match.orElse(() => "No connections recorded"),
                  ),
                ),
                Bool.match(filtered, {
                  onTrue: () => ui.el("button", { type: "button", on: { click: clear } }, "Clear filters"),
                  onFalse: () =>
                    ui.el("span", {}, "SSE and WebSocket activity appears here when an adapter reports it."),
                }),
              ),
            ),
            connectionTree(ui, view, { toggle, channel: choose, attempt, select, clear }, dock),
            ui.when(!dock && !!detail, () =>
              ui.option(Option.fromUndefinedOr(channel), (c) => channelActivity(ui, model, c, record, reveal)),
            ),
            ui.when(visible.length > 0 && (!detail || !record || !!selectedCommit), () =>
              ConnectionHistory(ui, {
                model: { ...model, channels: matches },
                selectedCommit,
                onCommit: (c) => SubscriptionRef.set(store.connections, { ...initialConnections, commit: c.entry }),
                onNavigation: (c) => openNavigation(store, timeline, c.entry),
              }),
            ),
            ui.when(!dock && record?.phase === "gap" && !selectedCommit, () =>
              ui.option(
                Arr.findLast(model.commits, (c) => c.origin === channel?.origin && c.index < (record?.index ?? 0)),
                (c) =>
                  ui.el(
                    "div",
                    { class: "cx-note cx-nav-link" },
                    svgIcon(ui, "navigate"),
                    "Last preceding commit",
                    ui.el("span", { class: "mono" }, `#${c.navigation}  ${c.href ?? "—"}`),
                    ui.el(
                      "button",
                      { type: "button", on: { click: () => openNavigation(store, timeline, c.entry) } },
                      "Open Navigation",
                      svgIcon(ui, "popout", 12),
                    ),
                  ),
              ),
            ),
          ),
        ),
        ConnectionInspector(ui, {
          model,
          channel,
          record,
          selectedCommit: Option.getOrUndefined(
            Option.filter(Option.fromUndefinedOr(selectedCommit), () => !selection.selected),
          ),
          onLive: live,
          onRecord: reveal,
          onNavigation: (c) => openNavigation(store, timeline, c.entry),
          onChannel: (c) =>
            SubscriptionRef.set(store.connections, {
              ...initialConnections,
              selected: c.key,
              commit: selection.commit,
            }),
        }),
      ),
      ui.when(dock, () => ScrubberBar(ui, {})),
    )
  },
)
