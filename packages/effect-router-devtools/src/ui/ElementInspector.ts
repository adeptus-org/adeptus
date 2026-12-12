import { Boolean as Bool, Effect, SubscriptionRef } from "effect"
import { Inspector } from "effect-router"
import type { Child, TemplateElement, TemplateUI } from "effect-router/renderer/template"
import { Page } from "effect-router/web"
import { ScrollArea, Tabs, Tree } from "effect-router-ui"
import { DevtoolsStore } from "../Store"
import type { DevtoolsStoreShape, TimelineEntry } from "../Store"
import { jsonTreeView } from "./JsonTree"
import { causeOf, causeView } from "./CauseView"
import { svgIcon } from "./Icons"

const KIND_COLOR: Record<string, string> = {
  navigation: "var(--k-nav)",
  load: "var(--k-load)",
  action: "var(--k-action)",
  cache: "var(--k-cache)",
  guard: "var(--k-guard)",
  optimistic: "var(--k-opt)",
  hydration: "var(--k-ssr)",
  dom: "var(--k-dom)",
  scope: "var(--text-3)",
}

/** Syncs the sliding `.thumb` CSS custom properties (`--thumb-x`, `--thumb-w`) on `.rs-seg`. */
const syncThumbRef = Page.ref<HTMLDivElement, string>()((el) =>
  Effect.sync(() => {
    const active = el.querySelector<HTMLButtonElement>("button[aria-checked='true']")
    if (!active) return
    el.style.setProperty("--thumb-x", `${active.offsetLeft}px`)
    el.style.setProperty("--thumb-w", `${active.offsetWidth}px`)
  }),
)

const renderEventDetailBody = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  entry: TimelineEntry,
  wide: boolean,
): TemplateElement<never, never> => {
  const rawObj = (entry.raw && typeof entry.raw === "object" ? entry.raw : {}) as Record<string, unknown>
  const eventTag = typeof rawObj._tag === "string" ? rawObj._tag : entry.row.tag
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ["event", eventTag],
    ...(entry.key ? [["key", entry.key] as const] : []),
    ...(entry.route ? [["route", entry.route] as const] : []),
    ...(entry.row.millis !== undefined ? [["took", `${entry.row.millis}ms`] as const] : []),
    ...(entry.causedBySeq ? [["cause", `after #${entry.causedBySeq}`] as const] : []),
  ]
  const causeEntries = causeOf(entry.raw)
  const diffs = wide && entry.journalSeq !== undefined && store.controls.diffAt
    ? store.controls.diffAt(Math.max(0, entry.journalSeq - 1), entry.journalSeq)
    : []

  return ui.el(
    "div",
    { class: Bool.match(wide, { onTrue: () => "sec", onFalse: () => "ev-detail" }) },
    ui.when(wide, () =>
      ui.el(
        "div",
        { class: "sec-head" },
        ui.el("span", { class: "ev-stripe", style: `background:${KIND_COLOR[entry.row.kind] ?? "var(--accent)"}` }),
        ui.el("span", { class: "cache-key" }, entry.row.title),
        ui.el(
          "span",
          { class: Bool.match(entry.row.tone === "bad", { onTrue: () => "tag-pill bad", onFalse: () => "tag-pill good" }) },
          entry.row.tag,
        ),
      )),
    ui.el(
      "div",
      { class: "kv-grid" },
      ...pairs.flatMap(([k, v]) => [ui.el("span", { class: "kv-k" }, k), ui.el("span", { class: "kv-v" }, v)]),
    ),
    ui.when(causeEntries.length > 0, () =>
      causeView(ui, causeEntries, {
        key: entry.key,
        onRetry: entry.key !== undefined ? () => store.controls.invalidate(entry.key!) : undefined,
        onFailNext: entry.key !== undefined && store.controls.setChaosRule !== undefined
          ? (reason) => store.controls.setChaosRule?.({
            id: `fail-${entry.key}`,
            target: "loader",
            match: entry.key!,
            fail: reason,
            enabled: true,
          })
          : undefined,
      })),
    ui.when(diffs.length > 0, () =>
      ui.el(
        "div",
        { style: "margin-bottom:10px" },
        ui.el("div", { class: "dep-col-title" }, `STATE AT #${entry.journalSeq} vs #${Math.max(0, (entry.journalSeq ?? 1) - 1)}`),
        ...diffs.map((d) =>
          ui.el(
            "div",
            { class: "diff-line", style: "padding:3px 0" },
            ui.el("span", { class: "diff-path" }, d.path),
            ui.el("span", { class: "diff-val-old" }, d.before === undefined ? "∅" : JSON.stringify(d.before)),
            ui.el("span", {}, "→"),
            ui.el("span", { class: "diff-val-new" }, d.after === undefined ? "∅" : JSON.stringify(d.after)),
          )),
      )),
    ui.el(
      "div",
      { class: "ev-actions", style: "margin-top:8px" },
      ui.when(entry.journalSeq !== undefined, () =>
        ui.el(
          "button",
          {
            class: "btn-warn",
            type: "button",
            on: {
              click: (e) => {
                e.stopPropagation()
                return store.travelTo(entry.journalSeq)
              },
            },
          },
          Bool.match(wide, { onTrue: () => `Travel to #${entry.journalSeq}`, onFalse: () => "Travel here" }),
        )),
      ui.when(entry.key !== undefined, () =>
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            on: {
              click: (e) => {
                e.stopPropagation()
                if (entry.key) store.controls.invalidate(entry.key)
              },
            },
          },
          "Invalidate",
        )),
    ),
    jsonTreeView(ui, entry.raw, "Event payload"),
  )
}

const renderDataTable = (
  ui: TemplateUI,
  title: string,
  obj: Record<string, unknown>,
  origObj: Record<string, unknown> | null,
  onCommitField: (key: string, nextVal: unknown) => void,
  onResetAll?: () => void,
): Child<never, never> => {
  const entriesList = Object.entries(obj)
  if (entriesList.length === 0) return ui.text("")
  const editedCount = entriesList.filter(([k, v]) => origObj !== null && JSON.stringify(origObj[k]) !== JSON.stringify(v)).length

  return ui.el(
    "div",
    { class: "xray-sec" },
    ui.el(
      "div",
      { class: "xray-sec-head" },
      ui.el("span", { class: "xray-sec-title" }, title),
      ui.when(editedCount > 0 && onResetAll !== undefined, () =>
        ui.fragment(
          ui.el("span", { class: "xray-sec-sub", style: "color:var(--warn)" }, `● ${editedCount} edited`),
          ui.el(
            "button",
            {
              class: "btn-ghost",
              type: "button",
              style: "padding:2px 7px",
              on: { click: () => onResetAll?.() },
            },
            "Reset",
          ),
        )),
    ),
    ui.el(
      "div",
      { class: "data-table" },
      ...entriesList.map(([k, v]) => {
        const isEdited = origObj !== null && JSON.stringify(origObj[k]) !== JSON.stringify(v)
        const typeLabel: string =
          typeof v === "boolean"
            ? "boolean"
            : typeof v === "string" && v.startsWith("[Function")
            ? "fn"
            : k === "id"
            ? "key"
            : typeof v === "string" && v.length > 40
            ? "text"
            : typeof v === "string" || typeof v === "number"
            ? typeof v
            : Array.isArray(v)
            ? "array"
            : v === null
            ? "null"
            : "json"

        const valueControl: Child<never, never> =
          typeof v === "boolean"
            ? ui.el(
              "button",
              {
                class: "ui-switch",
                type: "button",
                role: "switch",
                "aria-checked": v ? "true" : "false",
                "data-state": v ? "checked" : "unchecked",
                on: { click: () => onCommitField(k, !v) },
              },
              ui.el("span", { "data-slot": "thumb" }),
            )
            : typeof v === "string" && v.startsWith("[Function")
            ? ui.el("span", { class: "prop-ro" }, v)
            : typeof v === "string" || typeof v === "number"
            ? ui.el("input", {
              class: typeof v === "number" ? "prop-in num" : "prop-in",
              type: typeof v === "number" ? "number" : "text",
              value: String(v),
              on: {
                keydown: (e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    ;(e.currentTarget as HTMLInputElement).blur()
                  }
                },
                blur: (e) => {
                  const input = e.currentTarget as HTMLInputElement
                  const next = typeof v === "number" ? Number(input.value) : input.value
                  if (typeof v === "number" && Number.isNaN(next)) return
                  if (next !== v) onCommitField(k, next)
                },
              },
            })
            : ui.el("input", {
              class: "prop-in",
              value: JSON.stringify(v),
              on: {
                keydown: (e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    ;(e.currentTarget as HTMLInputElement).blur()
                  }
                },
                blur: (e) => {
                  const input = e.currentTarget as HTMLInputElement
                  try {
                    const parsed: unknown = JSON.parse(input.value)
                    onCommitField(k, parsed)
                  } catch {
                    // ignore invalid JSON
                  }
                },
              },
            })

        return ui.el(
          "div",
          { class: isEdited ? "data-row edited" : "data-row" },
          ui.el(
            "span",
            { class: "data-k" },
            ui.when(isEdited, () => ui.el("span", { class: "ed-dot" })),
            k,
          ),
          valueControl,
          ui.el(
            "span",
            { class: "data-type" },
            typeLabel,
            ui.when(isEdited && origObj !== null, () =>
              ui.el(
                "button",
                {
                  class: "data-undo",
                  type: "button",
                  title: `Revert ${k}`,
                  on: { click: () => { if (origObj) onCommitField(k, origObj[k]) } },
                },
                "↶",
              )),
          ),
        )
      }),
    ),
  )
}

const renderElementBody = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  info: Inspector.PickedElementInfo,
  selectedAncestorId: string | undefined,
  snapshot: Inspector.RouterInspectionSnapshot | null,
  inPane: boolean,
): TemplateElement<never, never> => {
  const ancestors = info.ancestors ?? []
  const selected = ancestors.find((a) => a.id === selectedAncestorId) ?? ancestors.at(-1)
  const src = selected?.source ?? (ancestors.length === 0 ? info : undefined)
  const showScreenRow = Boolean(selected?.ownsScreen && info.screen)
  const nodeRegions = selected ? selected.regions : (info.regions ?? (info.region ? [info.region] : []))

  const makeSeg = (
    current: "live" | "loading" | "error",
    onSelect: (mode: "live" | "loading" | "error") => void,
  ): TemplateElement<never, never> => {
    const opts: ReadonlyArray<readonly ["live" | "loading" | "error", string]> = [
      ["live", "Live"],
      ["loading", "Loading"],
      ["error", "Error"],
    ]
    return ui.el(
      "div",
      { class: "rs-seg", role: "radiogroup", "data-state": current, ref: syncThumbRef(current) },
      ui.el("span", { class: "thumb", "aria-hidden": "true" }),
      ...opts.map(([mode, label]) =>
        ui.el(
          "button",
          {
            type: "button",
            role: "radio",
            "aria-checked": current === mode ? "true" : "false",
            class: current === mode ? `on-${mode}` : "",
            on: { click: () => onSelect(mode) },
          },
          label,
        )),
    )
  }

  const rulesForRoute = src
    ? (snapshot?.rules ?? []).filter((r) => r.enabled !== false && r.target === "loader" && (r.match === src.routeId || r.match === src.key))
    : []
  const activeHold = rulesForRoute.find((r) => r.hold === true)
  const activeDelay = rulesForRoute.find((r) => (r.delayMillis ?? 0) > 0)
  const activeFail = rulesForRoute.find((r) => r.fail !== undefined)

  return ui.el(
    "div",
    { class: Bool.match(inPane, { onTrue: () => "insp-body", onFalse: () => "xray-card" }) },
    // 1. Element header
    ui.el(
      "div",
      { class: "el-head" },
      ui.el("span", { class: "el-tag-pill" }, `<${info.tagName}>`),
      ui.el("span", { class: "el-sel" }, info.selector),
      ui.when(!inPane, () =>
        ui.el(
          "button",
          {
            class: "icon-btn",
            type: "button",
            style: "margin-left:auto",
            title: "Dismiss Element inspector",
            on: { click: () => store.setPicked(null) },
          },
          svgIcon(ui, "close", 13),
        )),
    ),
    // 2. Interactive Ancestor Tree powered by `effect-router-ui` `Tree` (ARIA role="tree" + keyboard nav)
    ui.when(ancestors.length > 0, () =>
      Tree.Root(
        ui,
        store.ancestorTree,
        { attrs: { class: "anc-tree", "aria-label": "Component ancestor tree" } },
        ...ancestors.map((anc, depth) =>
          Tree.Item(
            ui,
            store.ancestorTree,
            {
              slotProps: { id: anc.id, level: depth + 1 },
              attrs: {
                class: selected?.id === anc.id ? "anc-row on" : "anc-row",
                style: `padding-left:${8 + depth * 14}px`,
                on: { click: () => SubscriptionRef.set(store.selectedAncestorId, anc.id) },
              },
            },
            ui.when(depth > 0, () => ui.el("span", { class: "anc-branch" }, "└")),
            ui.el("span", { class: "anc-name" }, anc.label),
            ui.el("span", { class: "anc-kind" }, anc.kind),
            ui.when(anc.hint !== undefined, () => ui.el("span", { class: "anc-hint" }, anc.hint ?? "")),
          )),
      )),
    // 3. SOURCE
    ui.when(src !== undefined, () => {
      const s = src!
      const rk = Inspector.parseReadableKey(s.key)
      const shortSvcs = s.serviceKeys.map((k) => (k.includes("/") ? k.slice(k.lastIndexOf("/") + 1) : k))
      return ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Source"),
          ui.when(s.stale === true, () => ui.el("span", { class: "span-chip warn" }, "● stale")),
          ui.when(s.stale === false, () =>
            ui.el("span", { class: "span-chip good" }, `● fresh${s.freshLeftMillis !== undefined ? ` ${Inspector.formatMs(s.freshLeftMillis)}` : ""}`)),
        ),
        ui.el(
          "div",
          { class: "kv-grid", style: "margin-bottom:0" },
          ui.el("span", { class: "kv-k" }, "query"),
          ui.el(
            "div",
            { class: "xray-sec-head" },
            ui.el("span", { class: "kv-v" }, rk.name),
            ...rk.chips.map((c) => ui.el("span", { class: "span-chip" }, c)),
          ),
          ui.when(s.lastLoadMillis !== undefined, () =>
            ui.fragment(
              ui.el("span", { class: "kv-k" }, "loaded"),
              ui.el(
                "span",
                { class: "kv-v" },
                `${s.lastLoadMillis}ms ${s.lastLoadOrigin === "server" ? "on the server" : "on the client"}${s.lastLoadSeq !== undefined ? ` · #${s.lastLoadSeq}` : ""}`,
              ),
            )),
          ui.when(shortSvcs.length > 0, () =>
            ui.fragment(
              ui.el("span", { class: "kv-k" }, "services"),
              ui.el(
                "div",
                { class: "xray-sec-head" },
                ...shortSvcs.slice(0, 3).map((svc) => ui.el("span", { class: "span-chip" }, svc)),
                ui.when(shortSvcs.length > 3, () => ui.el("span", { class: "span-chip" }, `+${shortSvcs.length - 3}`)),
              ),
            )),
        ),
      )
    }),
    // 4. RENDER STATE (strictly conditional: only if active page screen OR node owns ui.stream regions)
    ui.when(showScreenRow || nodeRegions.length > 0, () =>
      ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Render state"),
          ui.el("span", { class: "xray-sec-sub" }, "forces the view, not the data"),
        ),
        ui.when(showScreenRow && info.screen !== undefined, () => {
          const scr = info.screen!
          const dotTone = scr.override === "error" ? "bad" : scr.override === "loading" ? "warn" : "good"
          return ui.el(
            "div",
            { class: "rs-row" },
            ui.el("span", { class: `rs-dot ${dotTone}` }),
            ui.el("span", { class: "rs-name" }, "view"),
            ui.el("span", { class: "anc-kind" }, "whole level"),
            makeSeg(scr.override, (mode) => store.controls.overrideScreenState?.(scr.handleId, mode)),
          )
        }),
        ...nodeRegions.map((reg) => {
          const dotTone =
            reg.override === "error" || (reg.override === "live" && reg.realState === "Failed")
              ? "bad"
              : reg.override === "loading" || (reg.override === "live" && reg.realState === "Loading")
              ? "warn"
              : "good"
          return ui.el(
            "div",
            { class: "rs-row" },
            ui.el("span", { class: `rs-dot ${dotTone}` }),
            ui.el("span", { class: "rs-name" }, reg.name),
            ui.when(reg.hidden === true, () =>
              ui.el("span", { class: "anc-kind", title: "Hidden in the DOM (e.g. inactive tab or display: none)" }, "hidden")),
            makeSeg(reg.override, (mode) => store.controls.overrideRegionState?.(reg.handleId, mode)),
          )
        }),
      )),
    // 5. DATA (for selected Template)
    ui.when(selected?.template !== undefined, () => {
      const tpl = selected!.template!
      const dataObj = typeof tpl.data === "object" && tpl.data !== null && !Array.isArray(tpl.data)
        ? (tpl.data as Record<string, unknown>)
        : null
      const origObj = typeof tpl.originalData === "object" && tpl.originalData !== null && !Array.isArray(tpl.originalData)
        ? (tpl.originalData as Record<string, unknown>)
        : null
      if (!dataObj) return ui.text("")
      return renderDataTable(
        ui,
        `Data · ${tpl.routeId}`,
        dataObj,
        origObj,
        (k, nextVal) => store.controls.setTemplateData?.(tpl.handleId, { ...dataObj, [k]: nextVal }),
        () => store.controls.resetTemplateData?.(tpl.handleId),
      )
    }),
    // 6. PROPS / FOLLOWS (for selected Component)
    ui.when(selected?.component !== undefined, () => {
      const cmp = selected!.component!
      const propsObj = typeof cmp.props === "object" && cmp.props !== null && !Array.isArray(cmp.props)
        ? (cmp.props as Record<string, unknown>)
        : null
      const origProps = typeof cmp.originalProps === "object" && cmp.originalProps !== null && !Array.isArray(cmp.originalProps)
        ? (cmp.originalProps as Record<string, unknown>)
        : null
      return ui.fragment(
        propsObj && Object.keys(propsObj).length > 0
          ? renderDataTable(
            ui,
            "Props",
            propsObj,
            origProps,
            (k, nextVal) => store.controls.setComponentProps?.(cmp.handleId, { ...propsObj, [k]: nextVal }),
            () => store.controls.resetComponentProps?.(cmp.handleId),
          )
          : ui.text(""),
        Object.keys(cmp.follows).length > 0
          ? renderDataTable(
            ui,
            "Refs · SubscriptionRef",
            cmp.follows,
            null,
            (k, nextVal) => store.controls.setComponentFollow?.(cmp.handleId, k, nextVal),
          )
          : ui.text(""),
      )
    }),
    // 7. ELEMENT REF
    ui.when(info.ref !== undefined, () => {
      const refInfo = info.ref!
      return ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Element ref"),
          ui.el("span", { class: refInfo.active ? "span-chip good" : "span-chip bad" }, refInfo.active ? "Scope active" : "disposed"),
          ui.el(
            "button",
            {
              class: "btn-ghost",
              type: "button",
              style: "margin-left:auto",
              on: { click: () => store.controls.remountRef?.(refInfo.handleId) },
            },
            "Remount",
          ),
        ),
        ui.when(refInfo.capture !== undefined, () =>
          ui.el("span", { class: "prop-ro" }, `capture: ${JSON.stringify(refInfo.capture)}`)),
      )
    }),
    // 8. Footer Action Bar
    ui.when(src !== undefined, () => {
      const s = src!
      return ui.fragment(
        ui.el(
          "div",
          { class: "xray-footer" },
          ui.el(
            "button",
            { class: "btn-ghost", type: "button", on: { click: () => store.controls.invalidate(s.key) } },
            svgIcon(ui, "refresh", 12),
            "Invalidate",
          ),
          ui.when(store.controls.setChaosRule !== undefined, () =>
            ui.fragment(
              ui.el(
                "button",
                {
                  class: activeHold ? "btn-warn" : "btn-ghost",
                  type: "button",
                  on: {
                    click: () => {
                      if (activeHold) store.controls.removeChaosRule?.(activeHold.id)
                      else store.controls.setChaosRule?.({ id: `hold-${s.key}`, target: "loader", match: s.key, hold: true, enabled: true })
                    },
                  },
                },
                svgIcon(ui, "pause", 12),
                activeHold ? "✓ Hold" : "Hold",
              ),
              ui.el(
                "button",
                {
                  class: "btn-ghost",
                  type: "button",
                  style: activeDelay ? "border-color:var(--accent);color:var(--accent)" : "",
                  on: {
                    click: () => {
                      if (activeDelay) store.controls.removeChaosRule?.(activeDelay.id)
                      else store.controls.setChaosRule?.({ id: `delay-${s.key}`, target: "loader", match: s.key, delayMillis: 1500, enabled: true })
                    },
                  },
                },
                svgIcon(ui, "clock", 12),
                activeDelay ? `✓ +${activeDelay.delayMillis}ms` : "+1.5s",
              ),
              ui.el(
                "button",
                {
                  class: activeFail ? "btn-danger" : "btn-ghost",
                  type: "button",
                  on: {
                    click: () => {
                      if (activeFail) store.controls.removeChaosRule?.(activeFail.id)
                      else store.controls.setChaosRule?.({ id: `fail-${s.key}`, target: "loader", match: s.key, fail: "xray-fault", enabled: true })
                    },
                  },
                },
                svgIcon(ui, "bolt", 12),
                activeFail ? "✓ Fail" : "Fail",
              ),
            )),
          ui.when(s.lastLoadSeq !== undefined, () =>
            ui.el(
              "button",
              {
                class: "btn-warn",
                type: "button",
                style: "margin-left:auto",
                on: { click: () => store.travelTo(s.lastLoadSeq) },
              },
              svgIcon(ui, "history", 12),
              `#${s.lastLoadSeq}`,
            )),
        ),
        ui.when(Boolean(activeHold || activeDelay || activeFail), () =>
          ui.el(
            "div",
            { class: "impact-note", style: "display:flex;align-items:center;gap:8px;margin-bottom:0" },
            ui.el("span", {}, `Chaos armed for "${s.routeId}".`),
            ui.el(
              "button",
              {
                class: "btn-warn",
                type: "button",
                style: "margin-left:auto",
                on: { click: () => store.controls.invalidate(s.key) },
              },
              "Trigger now",
            ),
          )),
      )
    }),
  )
}

/** Right Inspector Pane in Pop-out mode: uses `effect-router-ui` `Tabs` for `Element | Event #N`. */
export const RightInspectorPane = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      picked: store.picked,
      selectedAncestorId: store.selectedAncestorId,
      selectedEntry: store.selectedEntry,
      entries: store.entries,
      snapshot: store.snapshot,
      tabTick: store.inspectorTabs.tick,
    }),
  },
  (_props: {}, { store }, ui, { picked, selectedAncestorId, selectedEntry, entries, snapshot }) => {
    const target = selectedEntry ?? entries.at(-1)
    if (!picked) {
      return ui.el(
        "aside",
        { class: "detail-col" },
        target
          ? renderEventDetailBody(ui, store, target, true)
          : ui.el("div", { class: "empty" }, "Select an event to inspect timing, state diff, and data."),
      )
    }
    const activeTab = store.inspectorTabs.instance.api.getValue() ?? "element"
    const evLabel = target?.journalSeq !== undefined ? `Event #${target.journalSeq}` : "Event"
    return ui.el(
      "aside",
      { class: "detail-col" },
      Tabs.Root(
        ui,
        store.inspectorTabs,
        { attrs: { class: "ui-tabs-root docked" } },
        Tabs.List(
          ui,
          store.inspectorTabs,
          { attrs: { class: "ui-tabs-list-insp", "aria-label": "Inspector view" } },
          Tabs.Tab(
            ui,
            store.inspectorTabs,
            { slotProps: { value: "element" }, attrs: { class: activeTab === "element" ? "insp-tab on" : "insp-tab" } },
            svgIcon(ui, "target", 13),
            "Element",
          ),
          Tabs.Tab(
            ui,
            store.inspectorTabs,
            { slotProps: { value: "event" }, attrs: { class: activeTab === "event" ? "insp-tab on" : "insp-tab" } },
            svgIcon(ui, "code", 13),
            evLabel,
          ),
          Tabs.Indicator(ui, store.inspectorTabs, { attrs: { class: "tab-ink" } }),
          ui.el(
            "button",
            {
              class: "icon-btn",
              type: "button",
              style: "margin-left:auto",
              title: "Close Element inspector",
              on: { click: () => store.setPicked(null) },
            },
            svgIcon(ui, "close", 13),
          ),
        ),
        Tabs.Panel(
          ui,
          store.inspectorTabs,
          { slotProps: { value: "element" }, attrs: { class: "ui-tab-panel col" } },
          ScrollArea.Root(
            ui,
            store.inspectorScroll,
            { attrs: { class: "ui-scroll-root" } },
            ScrollArea.Viewport(
              ui,
              store.inspectorScroll,
              { attrs: { class: "ui-scroll-viewport" } },
              ScrollArea.Content(
                ui,
                store.inspectorScroll,
                {},
                renderElementBody(ui, store, picked, selectedAncestorId, snapshot, true),
              ),
            ),
          ),
        ),
        Tabs.Panel(
          ui,
          store.inspectorTabs,
          { slotProps: { value: "event" }, attrs: { class: "ui-tab-panel col" } },
          ScrollArea.Root(
            ui,
            store.inspectorScroll,
            { attrs: { class: "ui-scroll-root" } },
            ScrollArea.Viewport(
              ui,
              store.inspectorScroll,
              { attrs: { class: "ui-scroll-viewport" } },
              ScrollArea.Content(
                ui,
                store.inspectorScroll,
                {},
                target
                  ? renderEventDetailBody(ui, store, target, true)
                  : ui.el("div", { class: "empty" }, "Select an event to inspect timing, state diff, and data."),
              ),
            ),
          ),
        ),
      ),
    )
  },
)

/** Compact inline X-Ray card for Docked mode. */
export const DockedElementCard = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      picked: store.picked,
      selectedAncestorId: store.selectedAncestorId,
      snapshot: store.snapshot,
    }),
  },
  (_props: {}, { store }, ui, { picked, selectedAncestorId, snapshot }) => {
    if (!picked) return ui.el("div", { style: "display:none" })
    return renderElementBody(ui, store, picked, selectedAncestorId, snapshot, false)
  },
)

export const inlineEventDetail = (ui: TemplateUI, store: DevtoolsStoreShape, entry: TimelineEntry) =>
  renderEventDetailBody(ui, store, entry, false)
