import { Boolean as Bool, Match, Option, Predicate } from "effect"
import type { Child, TemplateElement, TemplateUI } from "effect-router/renderer/template"

const parseJson = Option.liftThrowable((raw: string): unknown => JSON.parse(raw))

const formatTimestamp = (ms: number): string => {
  const d = new Date(ms)
  const pad = (n: number, len = 2) => String(n).padStart(len, "0")
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

const renderStringValue = (ui: TemplateUI, value: string): Child<never, never> => {
  if (value.startsWith("query:")) {
    const rest = value.slice("query:".length)
    const sep = rest.indexOf(":")
    const name = Bool.match(sep > 0, { onTrue: () => rest.slice(0, sep), onFalse: () => rest })
    const rawArgs = Bool.match(sep > 0, { onTrue: () => rest.slice(sep + 1), onFalse: () => "" })
    const parsedArgs = parseJson(rawArgs)
    return ui.el(
      "span",
      { class: "jv-qwrap" },
      ui.el("span", { class: "jv-qbadge" }, "query"),
      ui.el("span", { class: "jv-qname" }, name),
      Option.match(parsedArgs, {
        onNone: () => ui.text(""),
        onSome: (args) => ui.el("span", { class: "jv-qargs" }, JSON.stringify(args)),
      }),
    )
  }
  if (value.startsWith("tag:")) {
    return ui.el(
      "span",
      { class: "jv-qwrap" },
      ui.el("span", { class: "jv-tbadge" }, "tag"),
      ui.el("span", { class: "jv-qname" }, value.slice("tag:".length)),
    )
  }
  return ui.el("span", { class: "jv-str" }, JSON.stringify(value))
}

const renderNode = (
  ui: TemplateUI,
  value: unknown,
  keyName: string | undefined,
  depth: number,
): TemplateElement<never, never> => {
  const keyPrefix = (k: string | undefined): ReadonlyArray<Child<never, never>> =>
    k !== undefined ? [ui.el("span", { class: "jv-key" }, k), ui.el("span", { class: "jv-punct" }, ": ")] : []

  if (value === null) {
    return ui.el("div", { class: "jv-row" }, ...keyPrefix(keyName), ui.el("span", { class: "jv-null" }, "null"))
  }
  if (Predicate.isBoolean(value)) {
    return ui.el("div", { class: "jv-row" }, ...keyPrefix(keyName), ui.el("span", { class: "jv-bool" }, String(value)))
  }
  if (Predicate.isNumber(value)) {
    const isTimestamp = (keyName === "at" || keyName === "lastSeen") && value > 1_600_000_000_000
    return ui.el(
      "div",
      { class: "jv-row" },
      ...keyPrefix(keyName),
      ui.el("span", { class: "jv-num" }, String(value)),
      ui.when(isTimestamp, () => ui.el("span", { class: "jv-hint" }, ` // ${formatTimestamp(value)}`)),
    )
  }
  if (Predicate.isString(value)) {
    return ui.el("div", { class: "jv-row" }, ...keyPrefix(keyName), renderStringValue(ui, value))
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return ui.el("div", { class: "jv-row" }, ...keyPrefix(keyName), ui.el("span", { class: "jv-punct" }, "[]"))
    }
    return ui.el(
      "details",
      { class: "jv-branch", open: depth < 2 },
      ui.el(
        "summary",
        { class: "jv-summary" },
        ...keyPrefix(keyName),
        ui.el("span", { class: "jv-meta" }, `[ ${value.length} ${value.length === 1 ? "item" : "items"} ]`),
      ),
      ui.el(
        "div",
        { class: "jv-children" },
        ...value.slice(0, 60).map((item, idx) => renderNode(ui, item, String(idx), depth + 1)),
      ),
    )
  }
  if (Predicate.isObject(value)) {
    const entries = Object.entries(value)
    if (entries.length === 0) {
      return ui.el("div", { class: "jv-row" }, ...keyPrefix(keyName), ui.el("span", { class: "jv-punct" }, "{}"))
    }
    return ui.el(
      "details",
      { class: "jv-branch", open: depth < 2 },
      ui.el(
        "summary",
        { class: "jv-summary" },
        ...keyPrefix(keyName),
        ui.el("span", { class: "jv-meta" }, `{ ${entries.length} ${entries.length === 1 ? "key" : "keys"} }`),
      ),
      ui.el(
        "div",
        { class: "jv-children" },
        ...entries.slice(0, 60).map(([k, v]) => renderNode(ui, v, k, depth + 1)),
      ),
    )
  }
  return ui.el(
    "div",
    { class: "jv-row" },
    ...keyPrefix(keyName),
    ui.el("span", { class: "jv-punct" }, Match.value(value).pipe(Match.orElse((v) => JSON.stringify(v) ?? "undefined"))),
  )
}

/** Declarative syntax-highlighted JSON tree box built with `TemplateUI`. */
export const jsonTreeView = (
  ui: TemplateUI,
  value: unknown,
  title = "Event payload",
): TemplateElement<never, never> => {
  const serialized = JSON.stringify(value, null, 2)
  return ui.el(
    "div",
    { class: "jv-box" },
    ui.el(
      "div",
      { class: "jv-bar" },
      ui.el("span", { class: "jv-title" }, title),
      ui.el(
        "button",
        {
          class: "jv-btn",
          type: "button",
          on: {
            click: () => {
              void navigator.clipboard?.writeText(serialized).catch(() => undefined)
            },
          },
        },
        "Copy",
      ),
    ),
    ui.el("div", { class: "jv-body" }, renderNode(ui, value, undefined, 0)),
  )
}
