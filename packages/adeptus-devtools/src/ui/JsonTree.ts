import { Array as Arr, Boolean as Bool, DateTime, Match, Option, Predicate, String as Str } from "effect"
import type { Child, TemplateElement, TemplateUI } from "@adeptus/core/renderer/template"

const parseJson = Option.liftThrowable((raw: string): unknown => JSON.parse(raw))

const formatTimestamp = (stamp: DateTime.Zoned): string => {
  const { hour, minute, second, millisecond } = DateTime.toParts(stamp)
  const pad = (n: number, len = 2) => String(n).padStart(len, "0")
  return `${pad(hour)}:${pad(minute)}:${pad(second)}.${pad(millisecond, 3)}`
}

const renderStringValue = Match.fn((_ui: TemplateUI, value: string) => value).pipe(
  Match.when(Str.startsWith("query:"), (value, ui) => {
    const rest = value.slice("query:".length)
    const { name, args } = Option.match(
      Option.liftPredicate(rest.indexOf(":"), (i) => i > 0),
      {
        onNone: () => ({ name: rest, args: Option.none() }),
        onSome: (i) => ({ name: rest.slice(0, i), args: parseJson(rest.slice(i + 1)) }),
      },
    )
    return ui.el(
      "span",
      { class: "jv-qwrap" },
      ui.el("span", { class: "jv-qbadge" }, "query"),
      ui.el("span", { class: "jv-qname" }, name),
      ui.option(args, (data) => ui.el("span", { class: "jv-qargs" }, JSON.stringify(data))),
    )
  }),
  Match.when(Str.startsWith("tag:"), (value, ui) =>
    ui.el(
      "span",
      { class: "jv-qwrap" },
      ui.el("span", { class: "jv-tbadge" }, "tag"),
      ui.el("span", { class: "jv-qname" }, value.slice("tag:".length)),
    ),
  ),
  Match.orElse((value, ui) => ui.el("span", { class: "jv-str" }, JSON.stringify(value))),
)

const keyPrefix = (ui: TemplateUI, key: string | undefined) =>
  Arr.fromNullishOr(key).flatMap((name) => [
    ui.el("span", { class: "jv-key" }, name),
    ui.el("span", { class: "jv-punct" }, ": "),
  ])

const row = (ui: TemplateUI, key: string | undefined, ...content: Array<Child<never, never>>) =>
  ui.el("div", { class: "jv-row" }, ...keyPrefix(ui, key), ...content)

const branch = <A>(
  ui: TemplateUI,
  key: string | undefined,
  depth: number,
  items: ReadonlyArray<A>,
  brackets: string,
  unit: string,
  render: (item: A, index: number) => TemplateElement<never, never>,
) =>
  Arr.match(items, {
    onEmpty: () => row(ui, key, ui.el("span", { class: "jv-punct" }, brackets)),
    onNonEmpty: (values) => {
      const label = Bool.match(values.length === 1, { onTrue: () => unit, onFalse: () => `${unit}s` })
      return ui.el(
        "details",
        { class: "jv-branch", open: depth < 2 },
        ui.el(
          "summary",
          { class: "jv-summary" },
          ...keyPrefix(ui, key),
          ui.el("span", { class: "jv-meta" }, `${brackets[0]} ${values.length} ${label} ${brackets[1]}`),
        ),
        ui.el("div", { class: "jv-children" }, ...values.slice(0, 60).map(render)),
      )
    },
  })

type RenderNode = (ui: TemplateUI, key: string | undefined, depth: number, value: unknown) => TemplateElement

const renderNode: RenderNode = Match.fn<Parameters<RenderNode>, unknown>((_ui, _key, _depth, value) => value).pipe(
  Match.when(null, (_, ui, key) => row(ui, key, ui.el("span", { class: "jv-null" }, "null"))),
  Match.when(Match.boolean, (v, ui, key) => row(ui, key, ui.el("span", { class: "jv-bool" }, String(v)))),
  Match.when(Match.number, (v, ui, key) =>
    row(
      ui,
      key,
      ui.el("span", { class: "jv-num" }, String(v)),
      ui.when((key === "at" || key === "lastSeen") && v > 1_600_000_000_000, () =>
        ui.option(DateTime.makeZoned(v), (stamp) =>
          ui.el("span", { class: "jv-hint" }, ` // ${formatTimestamp(stamp)}`),
        ),
      ),
    ),
  ),
  Match.when(Match.string, (v, ui, key) => row(ui, key, renderStringValue(ui, v))),
  Match.when(Arr.isArray, (items, ui, key, depth) =>
    branch(ui, key, depth, items, "[]", "item", (item, i) => renderNode(ui, String(i), depth + 1, item)),
  ),
  Match.when(Predicate.isObject, (obj, ui, key, depth) =>
    branch(ui, key, depth, Object.entries(obj), "{}", "key", ([k, value]) => renderNode(ui, k, depth + 1, value)),
  ),
  Match.orElse((v, ui, key) => row(ui, key, ui.el("span", { class: "jv-punct" }, JSON.stringify(v) ?? "undefined"))),
)

/** Declarative syntax-highlighted JSON tree box built with `TemplateUI`. */
export const jsonTreeView = (
  ui: TemplateUI,
  value: unknown,
  title = "Event payload",
  collapseLong = false,
): TemplateElement<never, never> => {
  const serialized = JSON.stringify(value, null, 2)
  const compact = collapseLong && (serialized?.split("\n", 9).length ?? 0) > 8
  const tags = Bool.match(compact, {
    onTrue: () => ({ box: "details", bar: "summary" }) as const,
    onFalse: () => ({ box: "div", bar: "div" }) as const,
  })
  return ui.el(
    tags.box,
    { class: "jv-box" },
    ui.el(
      tags.bar,
      { class: "jv-bar" },
      ui.el("span", { class: "jv-title" }, title),
      ui.el(
        "button",
        {
          class: "jv-btn",
          type: "button",
          on: {
            click: (event) => {
              // Copying from a summary must not toggle the payload.
              event.preventDefault()
              void globalThis.navigator?.clipboard?.writeText(serialized).catch(() => undefined)
            },
          },
        },
        "Copy",
      ),
    ),
    ui.el("div", { class: "jv-body" }, renderNode(ui, undefined, 0, value)),
  )
}
