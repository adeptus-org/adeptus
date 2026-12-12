import { Effect, SubscriptionRef } from "effect"
import { Inspector } from "effect-router"
import { Page } from "effect-router/web"
import { DevtoolsStore } from "../Store"
import { svgIcon } from "./Icons"
import type { IconName } from "./Icons"

interface PaletteCommand {
  readonly id: string
  readonly section: "CACHE" | "LAB" | "GO TO" | "LAYOUT"
  readonly icon: IconName
  readonly title: string
  readonly meta: string
  readonly run: () => Effect.Effect<void>
}

/** `Cmd+K` / `Ctrl+K` Command Palette (Screen 22). */
export const CommandPalette = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      open: store.paletteOpen,
      query: store.paletteQuery,
      snapshot: store.snapshot,
      entries: store.entries,
      networkProfile: store.networkProfile,
    }),
  },
  (_props: {}, { store }, ui, { open, query, snapshot, entries, networkProfile }) => {
    if (!open) return ui.el("div", { style: "display:none" })

    const close = () =>
      Effect.andThen(
        SubscriptionRef.set(store.paletteOpen, false),
        SubscriptionRef.set(store.paletteQuery, ""),
      )

    const cmds: Array<PaletteCommand> = []

    // Cache actions
    if (snapshot) {
      const stale = snapshot.cache.filter((c) => c.stale)
      if (stale.length > 0) {
        cmds.push({
          id: "inv-all-stale",
          section: "CACHE",
          icon: "refresh",
          title: "Invalidate all stale entries",
          meta: `${stale.length} keys`,
          run: () =>
            Effect.sync(() => {
              for (const c of stale) store.controls.invalidate(c.key)
            }),
        })
      }
      for (const c of snapshot.cache.slice(0, 6)) {
        const rk = Inspector.parseReadableKey(c.key)
        cmds.push({
          id: `inv-${c.key}`,
          section: "CACHE",
          icon: "refresh",
          title: `Invalidate ${rk.name}`,
          meta: c.stale ? "stale" : `fresh ${Inspector.formatMs(c.freshLeftMillis)}`,
          run: () => Effect.sync(() => store.controls.invalidate(c.key)),
        })
      }
    }

    // Lab / Network profiles
    cmds.push(
      {
        id: "net-slow-3g",
        section: "LAB",
        icon: "clock",
        title: networkProfile === "slow-3g" ? "Disable Slow 3G" : "Slow 3G: +800ms to every loader",
        meta: "preset",
        run: () => store.setNetworkProfile(networkProfile === "slow-3g" ? "off" : "slow-3g"),
      },
      {
        id: "net-fast-3g",
        section: "LAB",
        icon: "clock",
        title: networkProfile === "fast-3g" ? "Disable Fast 3G" : "Fast 3G: +150ms to every loader",
        meta: "preset",
        run: () => store.setNetworkProfile(networkProfile === "fast-3g" ? "off" : "fast-3g"),
      },
      {
        id: "net-offline",
        section: "LAB",
        icon: "bolt",
        title: networkProfile === "offline" ? "Go back online" : "Offline: fail every loader",
        meta: "preset",
        run: () => store.setNetworkProfile(networkProfile === "offline" ? "off" : "offline"),
      },
      {
        id: "clear-chaos",
        section: "LAB",
        icon: "lab",
        title: "Clear all chaos rules",
        meta: `${snapshot?.rules.length ?? 0} active`,
        run: () =>
          Effect.andThen(
            store.setNetworkProfile("off"),
            Effect.sync(() => store.controls.clearChaosRules?.()),
          ),
      },
    )

    // Go to routes & recent events
    for (const r of (snapshot?.routes ?? []).filter((r) => !r.path.includes(":")).slice(0, 6)) {
      cmds.push({
        id: `route-${r.id}`,
        section: "GO TO",
        icon: "navigate",
        title: r.path,
        meta: `route · ${r.id}`,
        run: () => Effect.sync(() => store.controls.navigate?.(r.path)),
      })
    }
    for (const ev of entries.filter((e) => e.journalSeq !== undefined).slice(-4).reverse()) {
      cmds.push({
        id: `ev-${ev.journalSeq}`,
        section: "GO TO",
        icon: "history",
        title: `#${ev.journalSeq} · ${ev.row.title}`,
        meta: "travel",
        run: () => store.travelTo(ev.journalSeq),
      })
    }

    // Layout / preferences
    cmds.push({
      id: "reset-layout",
      section: "LAYOUT",
      icon: "refresh",
      title: "Reset DevTools layout & preferences",
      meta: "localStorage",
      run: () => store.resetLayout(),
    })

    const needle = query.trim().toLowerCase()
    const filtered = needle.length === 0
      ? cmds
      : cmds.filter((c) => `${c.section} ${c.title} ${c.meta}`.toLowerCase().includes(needle))

    const grouped = (["CACHE", "LAB", "GO TO", "LAYOUT"] as const)
      .map((section) => ({ section, items: filtered.filter((c) => c.section === section) }))
      .filter((g) => g.items.length > 0)

    return ui.el(
      "div",
      {
        class: "palette-backdrop",
        on: {
          click: (e) => (e.target === e.currentTarget ? close() : Effect.void),
        },
      },
      ui.el(
        "div",
        { class: "palette-panel", role: "dialog", "aria-label": "DevTools command palette" },
        ui.el(
          "div",
          { class: "palette-input-row" },
          svgIcon(ui, "search", 14),
          ui.el("input", {
            class: "palette-input",
            placeholder: "Type a command, route, or cache key…",
            value: query,
            autofocus: true,
            on: {
              input: (e) => SubscriptionRef.set(store.paletteQuery, (e.currentTarget as HTMLInputElement).value),
              keydown: (e) => {
                if (e.key === "Escape") return close()
                if (e.key === "Enter" && filtered[0]) {
                  e.preventDefault()
                  return Effect.andThen(filtered[0].run(), close())
                }
                return Effect.void
              },
            },
          }),
          ui.el("span", { class: "kbd-chip" }, "esc"),
        ),
        ui.el(
          "div",
          { class: "palette-list" },
          ui.when(grouped.length === 0, () =>
            ui.el("div", { class: "empty" }, `No commands matching "${query}".`)),
          ...grouped.map((g) =>
            ui.fragment(
              ui.el("div", { class: "palette-sec" }, g.section),
              ...g.items.map((cmd, idx) =>
                ui.el(
                  "button",
                  {
                    class: idx === 0 && g === grouped[0] ? "palette-item active" : "palette-item",
                    type: "button",
                    on: { click: () => Effect.andThen(cmd.run(), close()) },
                  },
                  ui.el("span", { class: "palette-ico" }, svgIcon(ui, cmd.icon, 13)),
                  ui.el("span", { class: "palette-title" }, cmd.title),
                  ui.el("span", { class: "palette-meta" }, cmd.meta),
                )),
            )),
        ),
        ui.el(
          "div",
          { class: "palette-foot" },
          ui.el("span", {}, "↵ run first match"),
          ui.el("span", {}, "esc close"),
          ui.el("span", { style: "margin-left:auto" }, "⌘K toggle"),
        ),
      ),
    )
  },
)
