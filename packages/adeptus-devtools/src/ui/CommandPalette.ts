import { Array as Arr, Boolean as Bool, Effect, Iterable, pipe } from "effect"
import type { Inspector } from "@adeptus/core"
import { Page } from "@adeptus/core/web"
import { Command, Dialog } from "@adeptus/ui"
import { formatMs, parseReadableKey } from "../TraceLabels"
import { Lab, type LabShape, type NetworkProfile } from "../Lab"
import { DevtoolsStore, type DevtoolsStoreShape } from "../Store"
import type { BoundedLog } from "../BoundedLog"
import { Timeline, type TimelineEntry, type TimelineShape } from "../Timeline"
import { svgIcon } from "./Icons"
import type { IconName } from "./Icons"

interface PaletteCommand {
  readonly id: string
  readonly icon: IconName
  readonly title: string
  readonly meta: string
  readonly run: () => Effect.Effect<void>
}

const networkPresets = [
  { id: "slow-3g", icon: "clock", turnOn: "Slow 3G: +800ms to every loader", turnOff: "Disable Slow 3G" },
  { id: "fast-3g", icon: "clock", turnOn: "Fast 3G: +150ms to every loader", turnOff: "Disable Fast 3G" },
  { id: "offline", icon: "bolt", turnOn: "Offline: fail every loader", turnOff: "Go back online" },
] as const

const labCommands = (
  store: DevtoolsStoreShape,
  lab: LabShape,
  profile: NetworkProfile,
  count: number,
): Array<PaletteCommand> => [
  ...networkPresets.map(({ id, icon, turnOn, turnOff }) => ({
    id: `net-${id}`,
    icon,
    meta: "preset",
    ...Bool.match(profile === id, {
      onTrue: () => ({ title: turnOff, run: () => lab.setNetworkProfile("off") }),
      onFalse: () => ({ title: turnOn, run: () => lab.setNetworkProfile(id) }),
    }),
  })),
  {
    id: "clear-chaos",
    icon: "lab",
    title: "Clear all chaos rules",
    meta: `${count} active`,
    run: () =>
      Effect.andThen(
        lab.setNetworkProfile("off"),
        Effect.sync(() => store.controls.command({ _tag: "ClearChaosRules" })),
      ),
  },
]

const cacheCommands = (
  { controls }: DevtoolsStoreShape,
  cache: ReadonlyArray<Inspector.CacheEntryInfo>,
): Array<PaletteCommand> => {
  const stale = cache.filter((entry) => entry.stale)
  const bulk = Arr.match(stale, {
    onEmpty: () => [],
    onNonEmpty: (entries): Array<PaletteCommand> => [
      {
        id: "inv-all-stale",
        icon: "refresh",
        title: "Invalidate all stale entries",
        meta: `${entries.length} keys`,
        run: () =>
          Effect.sync(() => {
            controls.command({ _tag: "Invalidate", keys: entries.map((entry) => entry.key) })
          }),
      },
    ],
  })
  return [
    ...bulk,
    ...cache.slice(0, 6).map((entry): PaletteCommand => ({
      id: `inv-${entry.key}`,
      icon: "refresh",
      title: `Invalidate ${parseReadableKey(entry.key).name}`,
      meta: Bool.match(entry.stale, {
        onTrue: () => "stale",
        onFalse: () => `fresh ${formatMs(entry.freshLeftMillis)}`,
      }),
      run: () => Effect.sync(() => controls.command({ _tag: "Invalidate", keys: [entry.key] })),
    })),
  ]
}

// Read backwards, stopping as soon as four distinct local states are available.
const recentCommands = (timeline: TimelineShape, entries: BoundedLog<TimelineEntry>): Array<PaletteCommand> => {
  const seen = new Set<number>()
  return pipe(
    entries.newestFirst(),
    Iterable.flatMap(({ journalSeq, row }) => Arr.fromNullishOr(journalSeq).map((seq) => ({ seq, row }))),
    Iterable.filter(({ seq }) => !seen.has(seq)),
    Iterable.take(4),
    (recent) =>
      Array.from(recent, ({ seq, row }) => {
        seen.add(seq)
        return {
          id: `ev-${seq}`,
          icon: "history",
          title: `#${seq} · ${row.title}`,
          meta: "travel",
          run: () => timeline.travelTo(seq),
        }
      }),
  )
}

/** The command list only subscribes to the journal while the dialog is present. */
const PaletteContents = Page.component(
  {
    uses: { store: DevtoolsStore, timeline: Timeline, lab: Lab },
    follows: ({ store, timeline, lab }) => ({
      tick: store.paletteCommands.tick,
      query: store.paletteQuery,
      snapshot: store.snapshot,
      entries: timeline.entries,
      networkProfile: lab.networkProfile,
    }),
  },
  (_props: {}, { store, timeline, lab }, ui, { query, snapshot, entries, networkProfile }) => {
    const commands = store.paletteCommands
    const routes = (snapshot?.routes ?? [])
      .filter((route) => !route.path.includes(":"))
      .slice(0, 6)
      .map((route): PaletteCommand => ({
        id: `route-${route.id}`,
        icon: "navigate",
        title: route.path,
        meta: `route · ${route.id}`,
        run: () => Effect.sync(() => store.controls.command({ _tag: "Navigate", href: route.path })),
      }))
    const instances: PaletteCommand = {
      id: "open-instances",
      icon: "instances",
      title: "Inspect mounted instances",
      meta: "routes · scopes · components · streams",
      run: () => Effect.sync(() => store.mainTabs.instance.api.setValue("instances")),
    }
    const connections: PaletteCommand = {
      id: "open-connections",
      icon: "connections",
      title: "Inspect connections",
      meta: "SSE · WebSocket",
      run: () => Effect.sync(() => store.mainTabs.instance.api.setValue("connections")),
    }
    const reset: PaletteCommand = {
      id: "reset-layout",
      icon: "refresh",
      title: "Reset DevTools layout & preferences",
      meta: "localStorage",
      run: () => store.resetLayout(),
    }
    const grouped = [
      { section: "CACHE", items: cacheCommands(store, snapshot?.cache ?? []) },
      { section: "LAB", items: labCommands(store, lab, networkProfile, snapshot?.rules.length ?? 0) },
      { section: "GO TO", items: [instances, connections, ...routes, ...recentCommands(timeline, entries)] },
      { section: "LAYOUT", items: [reset] },
    ].filter((group) => group.items.length > 0)

    return Command.Root(
      ui,
      commands,
      { attrs: { class: "palette-commands" } },
      ui.el(
        "div",
        { class: "palette-input-row" },
        svgIcon(ui, "search", 14),
        Command.Input(ui, commands, {
          attrs: {
            class: "palette-input",
            "aria-label": "Search commands",
            placeholder: "Type a command, route, or cache key…",
          },
        }),
        Dialog.Close(
          ui,
          store.paletteDialog,
          {
            attrs: { class: "kbd-chip", "aria-label": "Close command palette" },
          },
          "esc",
        ),
      ),
      Command.List(
        ui,
        commands,
        { attrs: { class: "palette-list", "aria-label": "DevTools commands" } },
        ...grouped.map(({ section, items }) =>
          Command.Group(
            ui,
            commands,
            { slotProps: { id: section } },
            Command.GroupLabel(
              ui,
              commands,
              {
                slotProps: { id: section, group: section },
                attrs: { class: "palette-sec" },
              },
              section,
            ),
            ...items.map((cmd) =>
              Command.Item(
                ui,
                commands,
                {
                  slotProps: {
                    value: cmd.id,
                    group: section,
                    label: cmd.title,
                    keywords: [section, cmd.meta, cmd.id],
                    onSelect: () => {
                      store.paletteDialog.instance.api.close()
                      Effect.runSync(cmd.run())
                    },
                  },
                  attrs: { class: "palette-item" },
                },
                ui.el("span", { class: "palette-ico" }, svgIcon(ui, cmd.icon, 13)),
                ui.el("span", { class: "palette-title" }, cmd.title),
                ui.el("span", { class: "palette-meta" }, cmd.meta),
              ),
            ),
          ),
        ),
      ),
      Command.Empty(ui, commands, { attrs: { class: "palette-empty empty" } }, `No commands matching "${query}".`),
      ui.el(
        "div",
        { class: "palette-foot" },
        ui.el("span", {}, "↑↓ choose"),
        ui.el("span", {}, "↵ run"),
        ui.el("span", {}, Bool.match(query.length > 0, { onTrue: () => "esc clear", onFalse: () => "esc close" })),
        ui.el("span", { style: "margin-left:auto" }, "⌘K toggle"),
      ),
    )
  },
)

export const CommandPalette = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      dialog: store.paletteDialog.tick,
      open: store.paletteOpen,
    }),
  },
  (_props: {}, { store }, ui, { open }) => {
    const dialog = store.paletteDialog
    return ui.el(
      "div",
      { class: "palette-host" },
      Dialog.Backdrop(ui, dialog, { attrs: { class: "palette-backdrop" } }),
      Dialog.Content(
        ui,
        dialog,
        {
          slotProps: { initialFocus: ".palette-input" },
          attrs: { class: "palette-panel", "aria-label": "DevTools command palette" },
        },
        ui.when(open, () => PaletteContents(ui, {})),
      ),
    )
  },
)
