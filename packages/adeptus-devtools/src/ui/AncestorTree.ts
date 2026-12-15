import { Boolean as Bool, Effect, Option } from "effect"
import type { TemplateUI } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { Tree } from "@adeptus/ui"
import type { PickedAncestor, PickedComponentInfo } from "../ChannelProtocol"
import { Selection } from "../Selection"
import { htmlElement } from "./DomTargets"
import { svgIcon } from "./Icons"

const glyphs = {
  component: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10",
  layout: "M3 3h18v18H3zM3 9h18M9 9v12",
  page: "M5 2h9l5 5v15H5zM14 2v6h5",
  template: "M3 4h18v16H3zM3 9h18",
  stream: "M2 12h5l3-8 4 16 3-8h5",
  branch: "M4 4v8q0 3 3 3h13m-5-5 5 5-5 5",
  key: "M14 11a5 5 0 1 0-2-2L2 19v3h4v-3h3v-3zM17 7h.1",
  eye: "M2 12Q12-3 22 12 12 27 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  pin: "M6 3h12v3l-2 1v5l3 2v2H5v-2l3-2V7L6 6zM12 16v6",
  tip: "M9 15c0-3-4-3-4-7a7 7 0 0 1 14 0c0 4-4 4-4 7M9 18h6M10 22h4",
}

const glyph = (ui: TemplateUI, name: keyof typeof glyphs) =>
  ui.svg(
    "svg",
    {
      width: 14,
      height: 14,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    ui.svg("path", { d: glyphs[name] }),
  )

type Identity = NonNullable<PickedComponentInfo["identity"]>

export const mountIdentity = (ui: TemplateUI, name: string, { kind, value, local }: Identity) =>
  ui.el(
    "div",
    { class: "xray-sec mount-identity" },
    ui.el(
      "div",
      { class: "xray-sec-head" },
      ui.el("span", { class: "xray-sec-title" }, "Mount identity"),
      ui.el(
        "span",
        { class: "mount-state", "data-local": String(local) },
        Bool.match(local, { onTrue: () => "Local state", onFalse: () => "No local state" }),
      ),
    ),
    ui.el(
      "div",
      { class: "mount-row" },
      "Component",
      ui.el("span", { class: "mount-name" }, glyph(ui, "component"), name),
    ),
    Bool.match(kind === "key", {
      onTrue: () =>
        ui.el(
          "div",
          { class: "mount-row" },
          "Explicit key ",
          ui.el("span", { class: "mount-key" }, glyph(ui, "key"), JSON.stringify(value)),
        ),
      onFalse: () =>
        ui.el("div", { class: "mount-row" }, "Logical position ", ui.el("span", { class: "mount-position" }, value)),
    }),
    ui.when(local && kind === "position", () =>
      ui.el(
        "p",
        { class: "mount-tip" },
        glyph(ui, "tip"),
        "If items can move, give each a stable key so its state moves with it.",
      ),
    ),
  )

const locationMessage = {
  above: "is above the viewport",
  below: "is below the viewport",
  outside: "is outside the viewport",
  unavailable: "is unavailable",
}

type TreeProps = {
  readonly ancestors: ReadonlyArray<PickedAncestor>
  readonly selected: PickedAncestor
}

/** Preview is temporary. Only a selection changes the component details below this tree. */
export const AncestorTree = Page.component(
  {
    uses: { selection: Selection },
    follows: ({ selection }) => ({
      tree: selection.ancestorTree.tick,
      enabled: selection.highlightEnabled,
      previewId: selection.previewAncestorId,
      status: selection.highlightStatus,
    }),
  },
  ({ ancestors, selected }: TreeProps, { selection }, ui, { enabled, previewId, status }) => {
    const tree = selection.ancestorTree
    const previewing = enabled && previewId !== null && previewId !== selected.id
    const clearPreview = () => selection.previewAncestor(null)
    const shortcut = (label: string, ...keys: string[]) =>
      ui.el("span", {}, ...keys.map((key) => ui.el("kbd", {}, key)), label)

    return ui.el(
      "section",
      { class: "ancestors" },
      ui.el(
        "div",
        { class: "anc-header" },
        ui.el("span", { class: "xray-sec-title" }, "Ancestors"),
        ui.el(
          "button",
          {
            class: "anc-toggle",
            type: "button",
            role: "switch",
            "aria-checked": String(enabled),
            on: { click: () => selection.setHighlightEnabled(!enabled) },
          },
          "Highlight in app",
          ui.el("span", { class: "ui-switch", "aria-hidden": "true" }, ui.el("span", { "data-slot": "thumb" })),
        ),
      ),
      Tree.Root(
        ui,
        tree,
        {
          attrs: {
            class: "anc-tree",
            "aria-label": "Component ancestor tree",
            on: {
              focusout: (event) =>
                Bool.match(htmlElement(event.relatedTarget)?.closest(".anc-tree") === event.currentTarget, {
                  onTrue: () => Effect.void,
                  onFalse: clearPreview,
                }),
            },
          },
        },
        ...ancestors.map(({ id, label, kind, hint, component }, depth) => {
          const active = selected.id === id
          const preview = previewing && previewId === id
          const identity = component?.identity
          const key = Option.map(
            Option.filter(Option.fromUndefinedOr(identity), (i) => i.kind === "key"),
            (i) => JSON.stringify(i.value),
          )
          const previewRow = () => selection.previewAncestor(id)
          const description = [
            kind,
            hint,
            ...Option.toArray(Option.map(key, (k) => `Key ${k}`)),
            identity?.local && "Local state",
          ]
            .filter(Boolean)
            .join(" · ")
          return Tree.Item(
            ui,
            tree,
            {
              slotProps: {
                value: id,
                parent: ancestors[depth - 1]?.id ?? null,
                label,
                branch: depth < ancestors.length - 1,
              },
              attrs: {
                key: id,
                class: ["anc-row", active && "on", preview && "preview"].filter(Boolean).join(" "),
                style: `--depth:${depth}`,
                title: `${label} · ${description}`,
                "aria-description": description,
                // Layout changes can move a different row under a stationary pointer.
                // Preview only deliberate movement, and stop listening once active.
                on: {
                  ...(!active && enabled && !preview && { pointermove: previewRow }),
                  pointerleave: clearPreview,
                  focus: previewRow,
                },
              },
            },
            ui.when(depth > 0, () => ui.el("span", { class: "anc-branch" }, glyph(ui, "branch"))),
            glyph(ui, kind),
            Tree.Label(ui, tree, { slotProps: { value: id }, attrs: { class: "anc-name" } }, label),
            ui.el("span", { class: "anc-kind" }, kind),
            ui.option(key, (text) => ui.el("span", { class: "anc-key" }, glyph(ui, "key"), ui.el("span", {}, text))),
            ui.when(identity?.local === true, () => ui.el("span", { class: "anc-state" }, "state")),
            ui.when(hint !== undefined && kind !== "component", () => ui.el("span", { class: "anc-hint" }, hint ?? "")),
            ui.when(preview, () =>
              ui.el("span", { class: "anc-preview" }, glyph(ui, "eye"), ui.el("span", {}, "Preview")),
            ),
            ui.when(active, () =>
              ui.el(
                "span",
                { class: "anc-selection", title: "Selected" },
                Bool.match(previewing || !enabled, {
                  onTrue: () => glyph(ui, "pin"),
                  onFalse: () => svgIcon(ui, "target"),
                }),
              ),
            ),
          )
        }),
      ),
      ui.el(
        "div",
        { class: "anc-shortcuts" },
        shortcut(Bool.match(enabled, { onTrue: () => "Preview", onFalse: () => "Focus" }), "↑", "↓"),
        shortcut("Select", "Enter"),
        ui.when(enabled, () => shortcut("Hide highlight", "Esc")),
      ),
      ui.option(
        Option.filter(
          Option.liftPredicate(status, (s) => s !== "visible"),
          () => enabled && !previewing,
        ),
        (location) =>
          ui.el(
            "div",
            { class: "anc-locate" },
            ui.el(
              "span",
              { role: "status" },
              ui.when(location === "above" || location === "below", () =>
                ui.el(
                  "span",
                  { "aria-hidden": "true" },
                  Bool.match(location === "above", {
                    onTrue: () => "↑",
                    onFalse: () => "↓",
                  }),
                ),
              ),
              ui.el("strong", {}, selected.label),
              ` ${locationMessage[location]}`,
            ),
            ui.when(location !== "unavailable", () =>
              ui.el(
                "button",
                { type: "button", on: { click: () => selection.scrollToAncestor } },
                svgIcon(ui, "target", 13),
                "Scroll into view",
              ),
            ),
          ),
      ),
    )
  },
)
