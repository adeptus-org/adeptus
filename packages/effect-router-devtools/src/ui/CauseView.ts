import { Boolean as Bool, Match, Option } from "effect"
import type { Journal } from "effect-router"
import type { TemplateElement, TemplateUI } from "effect-router/renderer/template"
import { svgIcon } from "./Icons"

const kindMeta = Match.type<Journal.CauseEntryKind>().pipe(
  Match.when("fail", () => ({ label: "FAIL", full: "Typed Fail (E)", hint: "Typed failure: an E your code declared.", cls: "cause-badge fail" })),
  Match.when("die", () => ({ label: "DIE", full: "Defect (Die)", hint: "Defect: a bug or throw. Not in E.", cls: "cause-badge die" })),
  Match.when("interrupt", () => ({ label: "INTERRUPT", full: "Interrupted", hint: "Cancelled on purpose (usually a newer navigation).", cls: "cause-badge interrupt" })),
  Match.exhaustive,
)

export interface CauseViewActions {
  readonly key?: string | undefined
  readonly onRetry?: (() => void) | undefined
  readonly onFailNext?: ((reason: string) => void) | undefined
}

/** Extracts `cause` entries from a raw journal event if present. */
export const causeOf = (raw: unknown): ReadonlyArray<Journal.CauseEntry> => {
  if (typeof raw !== "object" || raw === null || !("cause" in raw)) return []
  const value = (raw as { readonly cause?: unknown }).cause
  return Array.isArray(value) ? (value as ReadonlyArray<Journal.CauseEntry>) : []
}

const splitStackFrames = (stack: string) => {
  const lines = stack.split("\n").slice(1).map((l) => l.trim()).filter((l) => l.length > 0)
  const app: Array<string> = []
  const framework: Array<string> = []
  for (const line of lines) {
    if (line.includes("node_modules/") || line.includes("/packages/effect-router/")) {
      framework.push(line)
    } else {
      app.push(line)
    }
  }
  return { app, framework }
}

/**
 * Effect-native `Cause` explorer (screen 14): visually separates typed domain failures (`Fail`),
 * unexpected defects (`Die`), and fiber interruptions (`Interrupt`), filters app vs framework
 * stack frames, and offers Retry / Copy Cause / Fail-next actions.
 */
export const causeView = (
  ui: TemplateUI,
  entries: ReadonlyArray<Journal.CauseEntry>,
  actions: CauseViewActions = {},
): TemplateElement<never, never> => {
  const failCount = entries.filter((e) => e.kind === "fail").length
  const dieCount = entries.filter((e) => e.kind === "die").length
  const intCount = entries.filter((e) => e.kind === "interrupt").length
  const firstFail = entries.find((e) => e.kind === "fail" || e.kind === "die")
  const failReason = firstFail?.tag ?? firstFail?.message ?? "simulated-cause"

  return ui.el(
    "div",
    { class: "cause-box" },
    ui.el(
      "div",
      { class: "cause-head" },
      ui.el("span", {}, "EFFECT CAUSE"),
      ui.el(
        "div",
        { class: "cause-counts" },
        ui.when(failCount > 0, () => ui.el("span", { class: "cause-pill fail" }, `Typed failure ${failCount}`)),
        ui.when(dieCount > 0, () => ui.el("span", { class: "cause-pill die" }, `Defect ${dieCount}`)),
        ui.when(intCount > 0, () => ui.el("span", { class: "cause-pill interrupt" }, `Interrupted ${intCount}`)),
      ),
    ),
    ...entries.map((entry) => {
      const meta = kindMeta(entry.kind)
      const frames = Option.map(Option.fromUndefinedOr(entry.stack), splitStackFrames)
      return ui.el(
        "div",
        { class: `cause-item ${entry.kind}` },
        ui.el(
          "div",
          { class: "cause-row" },
          ui.el("span", { class: meta.cls, title: meta.hint }, meta.full),
          ui.option(Option.fromUndefinedOr(entry.tag), (tag) =>
            ui.el("span", { class: "cause-tag" }, tag)),
        ),
        ui.el("div", { class: "cause-msg" }, entry.message),
        ui.el("div", { class: "cause-hint" }, meta.hint),
        ui.option(frames, ({ app, framework }) =>
          ui.el(
            "div",
            { class: "cause-frames" },
            ui.when(app.length > 0, () =>
              ui.el(
                "div",
                { class: "cause-app-frames" },
                ui.el("div", { class: "cause-frames-title" }, "STACK · YOUR CODE ONLY"),
                ...app.slice(0, 4).map((line) => ui.el("div", { class: "cause-frame-line" }, line)),
              )),
            ui.when(framework.length > 0, () =>
              ui.el(
                "details",
                { class: "cause-stack" },
                ui.el("summary", {}, `${framework.length} effect / router frames hidden`),
                ui.el("pre", {}, framework.join("\n")),
              )),
          )),
      )
    }),
    ui.el(
      "div",
      { class: "cause-actions" },
      ui.when(actions.onRetry !== undefined, () =>
        ui.el(
          "button",
          { class: "btn-ghost", type: "button", on: { click: () => actions.onRetry?.() } },
          svgIcon(ui, "refresh", 12),
          "Retry load",
        )),
      ui.el(
        "button",
        {
          class: "btn-ghost",
          type: "button",
          on: {
            click: () => {
              const text = JSON.stringify(entries, null, 2)
              if (typeof navigator !== "undefined" && navigator.clipboard) {
                void navigator.clipboard.writeText(text)
              }
            },
          },
        },
        "Copy Cause",
      ),
      ui.when(actions.onFailNext !== undefined && actions.key !== undefined, () =>
        ui.el(
          "button",
          {
            class: "btn-danger",
            type: "button",
            style: "margin-left:auto",
            on: { click: () => actions.onFailNext?.(failReason) },
          },
          svgIcon(ui, "bolt", 12),
          Bool.match(firstFail !== undefined, { onTrue: () => "Fail like this next time", onFalse: () => "Fail next" }),
        )),
    ),
  )
}
