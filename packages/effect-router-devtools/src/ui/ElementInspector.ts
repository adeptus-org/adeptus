import { eventActions } from "./EventActions"
import { Array as Arr, Boolean as Bool, Effect, Match, Option, Predicate, String as Str } from "effect"
import { constVoid } from "effect/Function"
import { Inspector } from "effect-router"
import type * as ChannelProtocol from "../ChannelProtocol"
import type { Child, TemplateElement, TemplateUI } from "effect-router/renderer/template"
import { Page } from "effect-router/web"
import { ScrollArea, SegmentedControl, Tabs, Tree } from "effect-router-ui"
import { DevtoolsStore } from "../Store"
import { measurementFields, measurementScope } from "../Measurements"
import type { DevtoolsStoreShape, TimelineEntry } from "../Store"
import { jsonTreeView } from "./JsonTree"
import { drawDetail } from "./DrawDetail"
import { causeOf, causeView, type CauseViewActions } from "./CauseView"
import { isInput } from "./DomTargets"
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
  router: "var(--k-router)",
}

const renderModes = {
  live: "Live",
  loading: "Loading",
  error: "Error",
} satisfies Record<ChannelProtocol.PickedRegionInfo["override"], string>

const renderStateControl = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  key: string,
  label: string,
) => ui.option(Option.fromUndefinedOr(store.renderStateControls.get(key)), (handle) => {
  // Each row follows only its own handle, even when multiple regions coexist.
  const RenderState = Page.component(
    { uses: {}, follows: () => ({ tick: handle.tick }) },
    (_props: {}, _services, view) => {
      const current = handle.instance.api.getValue() ?? "live"
      return SegmentedControl.Root(
        view,
        handle,
        { attrs: { class: "rs-seg", "aria-label": label, "data-state": current } },
        SegmentedControl.Indicator(view, handle, { attrs: { class: "thumb" } }),
        ...Object.entries(renderModes).map(([mode, title]) =>
          SegmentedControl.Item(view, handle, {
            slotProps: { value: mode },
            attrs: { class: Bool.match(current === mode, { onTrue: () => `on-${mode}`, onFalse: () => "" }) },
          }, title)),
      )
    },
  )
  return RenderState(ui, {})
})

const causeActions = ({ controls }: DevtoolsStoreShape, key: string | undefined): CauseViewActions =>
  Option.match(Option.fromUndefinedOr(key), {
    onNone: () => ({}),
    onSome: (key) => ({
      key,
      onRetry: () => controls.invalidate(key),
      onFailNext: Option.fromUndefinedOr(controls.setChaosRule).pipe(
        Option.map((setRule) => (reason: string) => setRule({
          id: `fail-${key}`, target: "loader", match: key, fail: reason, enabled: true,
        })),
        Option.getOrUndefined,
      ),
    }),
  })

const eventSummary = (ui: TemplateUI, entry: TimelineEntry, wide: boolean) => {
  const raw = Option.liftPredicate(entry.raw, (raw) => "_tag" in raw)
  const event = Option.getOrUndefined(raw)
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ["event", event?._tag ?? entry.row.tag],
    ...Arr.fromNullishOr(entry.key).filter(Str.isNonEmpty).map((value) => ["key", value] as const),
    ...Arr.fromNullishOr(entry.route).filter(Str.isNonEmpty).map((value) => ["route", value] as const),
    ...Arr.fromNullishOr(entry.row.millis).map((ms) => ["took", `${ms}ms`] as const),
    ...Option.toArray(raw).flatMap(measurementFields),
    ...Arr.fromNullishOr(entry.causedBySeq).filter(Predicate.isTruthy).map((seq) => ["cause", `after #${seq}`] as const),
  ]
  return ui.fragment(
    ui.when(wide, () =>
      ui.el(
        "div",
        { class: "sec-head" },
        ui.el("span", { class: "ev-stripe", style: `background:${KIND_COLOR[entry.row.kind] ?? "var(--accent)"}` }),
        ui.el("span", { class: "cache-key" }, entry.row.title),
        ui.el("span", { class: `tag-pill ${entry.row.tone}` }, entry.row.tag),
      )),
    ui.option(Option.flatMapNullishOr(raw, measurementScope), (scope) => ui.el("p", { class: "measurement-scope" }, scope)),
    ui.el(
      "div",
      { class: "kv-grid" },
      ...pairs.flatMap(([k, v]) => [ui.el("span", { class: "kv-k" }, k), ui.el("span", { class: "kv-v" }, v)]),
    ),
  )
}

const stateDiff = (ui: TemplateUI, store: DevtoolsStoreShape, seq: number) => {
  const previous = Math.max(0, seq - 1)
  const diffs = store.controls.diffAt?.(previous, seq) ?? []
  return ui.when(diffs.length > 0, () =>
    ui.el(
      "div",
      { style: "margin-bottom:10px" },
      ui.el("div", { class: "dep-col-title" }, `STATE AT #${seq} vs #${previous}`),
      ...diffs.map((d) =>
        ui.el(
          "div",
          { class: "diff-line", style: "padding:3px 0" },
          ui.el("span", { class: "diff-path" }, d.path),
          ui.el("span", { class: "diff-val-old" }, JSON.stringify(d.before) ?? "∅"),
          ui.el("span", {}, "→"),
          ui.el("span", { class: "diff-val-new" }, JSON.stringify(d.after) ?? "∅"),
        )),
    ))
}

const renderEventDetailBody = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  entry: TimelineEntry,
  wide: boolean,
  entries: ReadonlyArray<TimelineEntry>,
): TemplateElement<never, never> => {
  const base = Bool.match(wide, { onTrue: () => "sec", onFalse: () => "ev-detail" })
  const detail = Match.value(entry.raw).pipe(
    Match.when({ _tag: "RenderPhaseRecorded", phase: "dom-patch" }, (event) => ({
      className: `${base} draw-detail`, summary: drawDetail(ui, event), collapseLong: true,
    })),
    Match.orElse(() => ({ className: base, summary: eventSummary(ui, entry, wide), collapseLong: false })),
  )
  const causeEntries = causeOf(entry.raw)
  const seq = Option.filter(Option.fromUndefinedOr(entry.journalSeq), () => store.controls.runId === undefined)
  return ui.el(
    "div",
    { class: detail.className },
    detail.summary,
    eventActions(ui, store, entry, entries),
    ui.when(causeEntries.length > 0, () => causeView(ui, causeEntries, causeActions(store, entry.key))),
    ui.option(Option.filter(seq, () => wide), (n) => stateDiff(ui, store, n)),
    ui.el(
      "div",
      { class: "ev-actions", style: "margin-top:8px" },
      ui.option(seq, (n) =>
        ui.el(
          "button",
          {
            class: "btn-warn",
            type: "button",
            on: {
              click: (e) => {
                e.stopPropagation()
                return store.travelTo(n)
              },
            },
          },
          Bool.match(wide, { onTrue: () => `Travel to #${n}`, onFalse: () => "Travel here" }),
        )),
      ui.option(Option.filter(Option.fromUndefinedOr(entry.key), () => store.controls.runId === undefined), (key) =>
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            on: {
              click: (e) => {
                e.stopPropagation()
                return Effect.when(Effect.sync(() => store.controls.invalidate(key)), Effect.succeed(Str.isNonEmpty(key)))
              },
            },
          },
          "Invalidate",
        )),
    ),
    jsonTreeView(ui, entry.raw, "Event payload", detail.collapseLong),
  )
}

const blurOnEnter = Match.type<KeyboardEvent>().pipe(
  Match.when({ key: "Enter", currentTarget: isInput }, (event) => {
    event.preventDefault()
    event.currentTarget.blur()
  }),
  Match.orElse(constVoid),
)

const parseJson = Option.liftThrowable((text: string): unknown => JSON.parse(text))

const fieldEditor = (ui: TemplateUI, key: string, value: unknown, commit: (next: unknown) => void) => {
  const onBlur = (read: (text: string) => Option.Option<unknown>) => (event: FocusEvent) =>
    Option.liftPredicate(event.currentTarget, isInput).pipe(
      Option.flatMap((input) => read(input.value)),
      Option.match({ onNone: constVoid, onSome: commit }),
    )

  const label = (type: string) => Bool.match(key === "id", { onTrue: () => "key", onFalse: () => type })
  return Match.value(value).pipe(
    Match.when(Match.boolean, (checked) => ({
      type: "boolean",
      control: ui.el(
        "button",
        {
          class: "ui-switch",
          type: "button",
          role: "switch",
          "aria-checked": String(checked),
          "data-state": Bool.match(checked, { onTrue: () => "checked", onFalse: () => "unchecked" }),
          on: { click: () => commit(!checked) },
        },
        ui.el("span", { "data-slot": "thumb" }),
      ),
    })),
    Match.when(Match.string, (text) => Match.value(text).pipe(
      Match.when(Str.startsWith("[Function"), () => ({ type: "fn", control: ui.el("span", { class: "prop-ro" }, text) })),
      Match.orElse(() => ({
        type: label(Bool.match(text.length > 40, { onTrue: () => "text", onFalse: () => "string" })),
        control: ui.el("input", {
          class: "prop-in", type: "text", value: text,
          on: { keydown: blurOnEnter, blur: onBlur((raw) => Option.liftPredicate(raw, (next) => next !== text)) },
        }),
      })),
    )),
    Match.when(Match.number, (n) => ({
      type: label("number"),
      control: ui.el("input", {
        class: "prop-in num", type: "number", value: String(n),
        on: {
          keydown: blurOnEnter,
          blur: onBlur((raw) => Option.liftPredicate(Number(raw), (next) => !Number.isNaN(next) && next !== n)),
        },
      }),
    })),
    Match.orElse((data) => ({
      type: label(Match.value(data).pipe(
        Match.when(Arr.isArray, () => "array"),
        Match.when(null, () => "null"),
        Match.orElse(() => "json"),
      )),
      control: ui.el("input", {
        class: "prop-in", value: JSON.stringify(data),
        on: { keydown: blurOnEnter, blur: onBlur(parseJson) },
      }),
    })),
  )
}

const renderDataTable = (
  ui: TemplateUI,
  title: string,
  value: unknown,
  original: unknown,
  onCommitField: (key: string, nextVal: unknown, current: Record<string, unknown>) => void,
  onResetAll?: () => void,
): Child<never, never> => ui.option(Option.liftPredicate(value, Predicate.isObject), (obj) => {
  const base = Option.liftPredicate(original, Predicate.isObject)
  const rows = Object.entries(obj).map(([key, field]) => ({
    key,
    field,
    edited: Option.filter(base, (prior) => JSON.stringify(prior[key]) !== JSON.stringify(field)),
  }))
  const editedCount = rows.filter((row) => Option.isSome(row.edited)).length
  return ui.when(rows.length > 0, () =>
    ui.el(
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
              { class: "btn-ghost", type: "button", style: "padding:2px 7px", on: { click: () => onResetAll?.() } },
              "Reset",
            ),
          )),
      ),
      ui.el(
        "div",
        { class: "data-table" },
        ...rows.map(({ key, field, edited }) => {
          const commit = (next: unknown) => onCommitField(key, next, obj)
          const editor = fieldEditor(ui, key, field, commit)
          const isEdited = Option.isSome(edited)
          return ui.el(
            "div",
            { class: Bool.match(isEdited, { onTrue: () => "data-row edited", onFalse: () => "data-row" }) },
            ui.el(
              "span",
              { class: "data-k" },
              ui.when(isEdited, () => ui.el("span", { class: "ed-dot" })),
              key,
            ),
            editor.control,
            ui.el(
              "span",
              { class: "data-type" },
              editor.type,
              ui.option(edited, (prior) =>
                ui.el(
                  "button",
                  {
                    class: "data-undo",
                    type: "button",
                    title: `Revert ${key}`,
                    on: { click: () => commit(prior[key]) },
                  },
                  "↶",
                )),
            ),
          )
        }),
      ),
    ))
})

const renderTone = (
  override: ChannelProtocol.PickedRegionInfo["override"],
  live: ChannelProtocol.PickedRegionInfo["realState"] = "Ready",
) => Match.value(override).pipe(
  Match.when("error", () => "bad"),
  Match.when("loading", () => "warn"),
  Match.when("live", () => ({ Failed: "bad", Loading: "warn", Ready: "good" })[live]),
  Match.exhaustive,
)

const chaosControls = (
  ui: TemplateUI,
  { controls }: DevtoolsStoreShape,
  source: ChannelProtocol.PickedLevelSource,
  rules: ReadonlyArray<Inspector.ChaosRule>,
) => {
  const applicable = rules.filter((rule) => rule.enabled !== false && rule.target === "loader" &&
    (rule.match === source.routeId || rule.match === source.key))
  const actions = [
    {
      name: "hold", icon: "pause", label: "Hold", preset: { hold: true },
      active: Arr.findFirst(applicable, (rule) => rule.hold === true),
      armed: () => ({ class: "btn-warn", label: "✓ Hold" }),
    },
    {
      name: "delay", icon: "clock", label: "+1.5s", preset: { delayMillis: 1500 },
      active: Arr.findFirst(applicable, (rule) => (rule.delayMillis ?? 0) > 0),
      armed: (rule: Inspector.ChaosRule) => ({
        class: "btn-ghost", style: "border-color:var(--accent);color:var(--accent)", label: `✓ +${rule.delayMillis}ms`,
      }),
    },
    {
      name: "fail", icon: "bolt", label: "Fail", preset: { fail: "xray-fault" },
      active: Arr.findFirst(applicable, (rule) => rule.fail !== undefined),
      armed: () => ({ class: "btn-danger", label: "✓ Fail" }),
    },
  ] as const

  return {
    armed: actions.some((action) => Option.isSome(action.active)),
    buttons: ui.option(Option.fromUndefinedOr(controls.setChaosRule), (setRule) =>
      ui.fragment(...actions.map((action) => {
        const { label, click, ...attrs } = Option.match(action.active, {
          onSome: (rule) => ({ ...action.armed(rule), click: () => controls.removeChaosRule?.(rule.id) }),
          onNone: () => ({
            class: "btn-ghost",
            label: action.label,
            click: () => setRule({
              id: `${action.name}-${source.key}`, target: "loader", match: source.key, enabled: true, ...action.preset,
            }),
          }),
        })
        return ui.el("button", { ...attrs, type: "button", on: { click } }, svgIcon(ui, action.icon, 12), label)
      }))),
  }
}

const renderElementBody = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  info: ChannelProtocol.PickedElementInfo,
  selectedAncestorId: string | undefined,
  snapshot: Inspector.RouterInspectionSnapshot | null,
  inPane: boolean,
): TemplateElement<never, never> => {
  const ancestors = info.ancestors ?? []
  const selected = ancestors.find((a) => a.id === selectedAncestorId) ?? ancestors.at(-1)
  const component = Option.fromUndefinedOr((selected ?? info).component)
  // A component or stream inherits its nearest route's source. An outer
  // layout's component must never point at the inner page's cache entry.
  const source = Option.match(Option.fromUndefinedOr(selected), {
    onNone: () => Option.some(info),
    onSome: (ancestor) => Arr.findLast(
      ancestors.slice(0, ancestors.indexOf(ancestor) + 1),
      node => Option.fromUndefinedOr(node.source),
    ),
  })
  const screen = Option.filter(Option.fromUndefinedOr(info.screen), () => selected?.ownsScreen === true)
  const nodeRegions = selected?.regions ?? info.regions ?? Arr.fromNullishOr(info.region)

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
              slotProps: { value: anc.id, parent: ancestors[depth - 1]?.id },
              attrs: {
                class: Bool.match(selected?.id === anc.id, { onTrue: () => "anc-row on", onFalse: () => "anc-row" }),
                style: `padding-left:${8 + depth * 14}px`,
              },
            },
            ui.when(depth > 0, () => ui.el("span", { class: "anc-branch" }, "└")),
            ui.el("span", { class: "anc-name" }, anc.label),
            ui.el("span", { class: "anc-kind" }, anc.kind),
            ui.when(anc.hint !== undefined, () => ui.el("span", { class: "anc-hint" }, anc.hint ?? "")),
          )),
      )),
    // 3. SOURCE
    ui.option(source, (s) => {
      const rk = Inspector.parseReadableKey(s.key)
      const shortSvcs = s.serviceKeys.map((k) => k.slice(k.lastIndexOf("/") + 1))
      return ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Source"),
          ui.el("span", { class: "xray-sec-sub" }, s.routeId),
          ui.when(s.stale === true, () => ui.el("span", { class: "span-chip warn" }, "● stale")),
          ui.when(s.stale === false, () =>
            ui.el("span", { class: "span-chip good" }, "● fresh",
              ui.option(Option.fromUndefinedOr(s.freshLeftMillis), (ms) => ui.text(` ${Inspector.formatMs(ms)}`)))),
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
          ui.option(Option.fromUndefinedOr(s.lastLoadMillis), (ms) =>
            ui.fragment(
              ui.el("span", { class: "kv-k" }, "loaded"),
              ui.el(
                "span",
                { class: "kv-v" },
                `${ms}ms on the ${s.lastLoadOrigin ?? "client"}`,
                ui.option(Option.fromUndefinedOr(s.lastLoadSeq), (seq) => ui.text(` · #${seq}`)),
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
    ui.option(Option.flatMapNullishOr(component, (cmp) => cmp.identity), ({ kind, value, local }) =>
      ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Mount identity"),
          ui.el("span", { class: "xray-sec-sub" }, Bool.match(local, {
            onTrue: () => "Local state", onFalse: () => "No local state",
          })),
        ),
        ui.el("div", { class: "kv-v" }, Match.value(kind).pipe(
          Match.when("key", () => `Explicit key ${JSON.stringify(value)}`),
          Match.when("position", () => `Logical position ${value}`),
          Match.exhaustive,
        )),
        ui.when(local && kind === "position", () =>
          ui.el("p", { class: "measurement-scope", style: "margin:0" },
            "If items can move, give each a stable key so its state moves with it.")),
      )),
    // 4. Render state belongs to the selected screen and its own stream regions.
    ui.when(Option.isSome(screen) || nodeRegions.length > 0, () =>
      ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Render state"),
          ui.el("span", { class: "xray-sec-sub" }, "forces the view, not the data"),
        ),
        ui.option(screen, (scr) => {
          const dotTone = renderTone(scr.override)
          return ui.el(
            "div",
            { class: "rs-row" },
            ui.el("span", { class: `rs-dot ${dotTone}` }),
            ui.el("span", { class: "rs-name" }, "view"),
            ui.el("span", { class: "anc-kind" }, "whole level"),
            renderStateControl(ui, store, `screen:${scr.handleId}`, "Screen render state"),
          )
        }),
        ...nodeRegions.map((reg) => {
          const dotTone = renderTone(reg.override, reg.realState)
          return ui.el(
            "div",
            { class: "rs-row" },
            ui.el("span", { class: `rs-dot ${dotTone}` }),
            ui.el("span", { class: "rs-name" }, reg.name),
            ui.when(reg.hidden === true, () =>
              ui.el("span", { class: "anc-kind", title: "Hidden in the DOM (e.g. inactive tab or display: none)" }, "hidden")),
            renderStateControl(ui, store, `region:${reg.handleId}`, `${reg.name} render state`),
          )
        }),
      )),
    // 5. DATA (for selected Template)
    ui.option(Option.fromUndefinedOr(selected?.template), (tpl) =>
      renderDataTable(
        ui, `Data · ${tpl.routeId}`, tpl.data, tpl.originalData,
        (key, next, data) => store.controls.setTemplateData?.(tpl.handleId, { ...data, [key]: next }),
        () => store.controls.resetTemplateData?.(tpl.handleId),
      )),
    // 6. PROPS / FOLLOWS (for selected Component)
    ui.option(component, (cmp) =>
      ui.fragment(
        renderDataTable(
          ui, "Props", cmp.props, cmp.originalProps,
          (key, next, props) => store.controls.setComponentProps?.(cmp.handleId, { ...props, [key]: next }),
          () => store.controls.resetComponentProps?.(cmp.handleId),
        ),
        renderDataTable(
          ui, "Refs · SubscriptionRef", cmp.follows, null,
          (key, next) => store.controls.setComponentFollow?.(cmp.handleId, key, next),
        ),
      )),
    // 7. ELEMENT REF
    ui.option(Option.fromUndefinedOr(info.ref), (refInfo) => {
      const status = Bool.match(refInfo.active, {
        onTrue: () => ({ cls: "span-chip good", label: "Scope active" }),
        onFalse: () => ({ cls: "span-chip bad", label: "disposed" }),
      })
      return ui.el(
        "div",
        { class: "xray-sec" },
        ui.el(
          "div",
          { class: "xray-sec-head" },
          ui.el("span", { class: "xray-sec-title" }, "Element ref"),
          ui.el("span", { class: status.cls }, status.label),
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
    ui.option(source, (s) => {
      const chaos = chaosControls(ui, store, s, snapshot?.rules ?? [])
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
          chaos.buttons,
          ui.when(s.lastLoadOrigin !== "server" && (s.lastLoadSeq ?? 0) > 0, () =>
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
        ui.when(chaos.armed, () =>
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

// Journal bursts update only the event label while the user edits an element.
export const InspectedEvent = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({ selectedEntry: store.selectedEntry, entries: store.entries }),
  },
  ({ label }: { label?: boolean }, { store }, ui, { selectedEntry, entries }) => {
    const target = selectedEntry ?? entries.at(-1)
    return Bool.match(label === true, {
      onTrue: () => ui.el("span", {}, Option.match(Option.fromUndefinedOr(target?.journalSeq), {
        onNone: () => "Event", onSome: (seq) => `Event #${seq}`,
      })),
      onFalse: () => Option.match(Option.fromUndefinedOr(target), {
        onSome: (entry) => renderEventDetailBody(ui, store, entry, true, entries),
        onNone: () => ui.el("div", { class: "empty" }, "Select an event to inspect timing, state diff, and data."),
      }),
    })
  },
)

/** Right Inspector Pane in Pop-out mode: uses `effect-router-ui` `Tabs` for `Element | Event #N`. */
export const RightInspectorPane = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      picked: store.picked,
      tabTick: store.inspectorTabs.tick,
    }),
  },
  (_props: {}, { store }, ui, { picked }) => {
    const activeTab = store.inspectorTabs.instance.api.getValue() ?? "element"
    const tabs = [
      { value: "element", icon: "target", title: () => "Element", content: () => InspectedElement(ui, { inPane: true }) },
      { value: "event", icon: "code", title: () => InspectedEvent(ui, { label: true }), content: () => InspectedEvent(ui, {}) },
    ] as const
    return ui.el(
      "aside",
      { class: "detail-col" },
      Option.match(Option.fromNullishOr(picked), {
        onNone: () => InspectedEvent(ui, {}),
        onSome: () =>
          Tabs.Root(
            ui,
            store.inspectorTabs,
            { attrs: { class: "ui-tabs-root inspector" } },
            ui.el(
              "div",
              { class: "ui-tabs-list-insp" },
              Tabs.List(
                ui,
                store.inspectorTabs,
                { attrs: { class: "insp-tabs", "aria-label": "Inspector view" } },
                ...tabs.map(({ value, icon, title }) =>
                  Tabs.Tab(
                    ui,
                    store.inspectorTabs,
                    {
                      slotProps: { value },
                      attrs: { class: Bool.match(activeTab === value, { onTrue: () => "insp-tab on", onFalse: () => "insp-tab" }) },
                    },
                    svgIcon(ui, icon, 13),
                    title(),
                  )),
                Tabs.Indicator(ui, store.inspectorTabs, { attrs: { class: "tab-ink" } }),
              ),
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
            ...tabs.map(({ value, content }) =>
              Tabs.Panel(
                ui,
                store.inspectorTabs,
                { slotProps: { value }, attrs: { class: "ui-tab-panel col" } },
                ui.when(activeTab === value, () =>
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
                        content(),
                      ),
                    ),
                  )),
              )),
          ),
      }),
    )
  },
)

const InspectedElement = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      picked: store.picked,
      selectedAncestorId: store.selectedAncestorId,
      tree: store.ancestorTree.tick,
      snapshot: store.snapshot,
    }),
  },
  ({ inPane }: { inPane: boolean }, { store }, ui, { picked, selectedAncestorId, snapshot }) =>
    Option.match(Option.fromNullishOr(picked), {
      onNone: () => ui.el("div", { style: "display:none" }),
      onSome: (info) => renderElementBody(ui, store, info, selectedAncestorId, snapshot, inPane),
    }),
)

export const DockedElementCard = (ui: TemplateUI, _props: {}) => InspectedElement(ui, { inPane: false })

export const inlineEventDetail = (ui: TemplateUI, store: DevtoolsStoreShape, entry: TimelineEntry, entries: ReadonlyArray<TimelineEntry>) =>
  renderEventDetailBody(ui, store, entry, false, entries)
