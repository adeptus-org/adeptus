import { Boolean as Bool, Effect, Option, Record as Records, Schema } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { Select } from "@adeptus/ui/select"
import { icon } from "../graphics"
import { Language, Mode, Policy, ProxyMode, Target, policies } from "./catalog"
import { initial, run, type Model, type Settings } from "./client"

const targets = { proxy: "Shared proxy", browser: "Browser" } satisfies Record<typeof Target.Type, string>
const languages = { en: "EN", es: "ES" } satisfies Record<typeof Language.Type, string>

// The lab's fixed buttons, each with its own stable id.
const controls = () => ({
  policy: Records.map(policies, (_, policy) => Button.local({ id: "cache-policy-" + policy })),
  target: Records.map(targets, (_, target) => Button.local({ id: "cache-target-" + target })),
  language: Records.map(languages, (_, language) => Button.local({ id: "cache-language-" + language })),
  once: Button.local({ id: "cache-read-once" }),
  twice: Button.local({ id: "cache-read-twice" }),
  publish: Button.local({ id: "cache-publish" }),
  origin: Button.local({ id: "cache-origin" }),
  reset: Button.local({ id: "cache-reset" }),
})
type Controls = ReturnType<typeof controls>

type Tools = Page.TemplateUI & { readonly state: Page.LocalState<Model> }
const choose = (ui: Tools, selection: Partial<Settings>) =>
  ui.state.update((model) => ({ ...model, ...selection, error: "" }))

interface ChoiceProps {
  readonly name: string
  readonly label: string
  readonly values: ReadonlyArray<string>
  readonly selected: string
  readonly change: (value: unknown) => Effect.Effect<void>
  readonly format: (value: string) => string
  readonly disabled: boolean
}

// Declare each select once with its own stable id.
const choice = (id: string) =>
  Page.component(
    { name: "CacheChoice", state: () => ({ open: false, select: Select.local({ id }) }) },
    (props: ChoiceProps, _, ui) => {
      const { open, select } = ui.state.value
      return select.render(
        {
          value: props.selected,
          open,
          disabled: props.disabled,
          itemToLabel: (value) => props.format(String(value)),
          onValueChange: props.change,
          onOpenChange: (next) => ui.state.update((state) => ({ ...state, open: next })),
        },
        () =>
          Select.Root(
            ui,
            select,
            { attrs: { class: "probe-select" } },
            // The visible caption is shorter than the control's name, which the trigger carries.
            ui.el("span", {}, props.name),
            Select.Trigger(
              ui,
              select,
              { attrs: { "aria-label": props.label } },
              Select.Value(ui, select),
              icon(ui, "down", 14),
            ),
            Select.Content(
              ui,
              select,
              { attrs: { class: "probe-select-list" } },
              ...props.values.map((value) =>
                Select.Item(
                  ui,
                  select,
                  { slotProps: { value } },
                  props.format(value),
                  Select.ItemIndicator(ui, select, {}, icon(ui, "tick", 14)),
                ),
              ),
            ),
          ),
      )
    },
  )
const PolicyChoice = choice("cache-policy")
const ModeChoice = choice("cache-mode")
const DirectiveChoice = choice("cache-directive")

const pick =
  <const A extends readonly string[]>(values: Schema.Literals<A>, change: (next: A[number]) => Effect.Effect<void>) =>
  (value: unknown) =>
    Option.match(Schema.decodeUnknownOption(values)(value), {
      onNone: () => Effect.void,
      onSome: change,
    })

const policyList = (ui: Tools, model: Model, buttons: Controls) =>
  ui.el(
    "aside",
    { class: "probe-panel probe-catalog", "aria-label": "Response policy" },
    ui.el("h2", {}, icon(ui, "layers"), "Response policies"),
    PolicyChoice(ui, {
      name: "Policy",
      label: "Response policy",
      values: Policy.literals,
      selected: model.policy,
      change: pick(Policy, (policy) => choose(ui, { policy })),
      format: (id) => (Schema.is(Policy)(id) ? policies[id].label : id),
      disabled: model.busy,
    }),
    ui.el(
      "div",
      { class: "probe-options" },
      ...Policy.literals.map((policy, index) =>
        buttons.policy[policy].render({ disabled: model.busy }, () =>
          Button.Root(
            ui,
            buttons.policy[policy],
            {
              attrs: {
                key: policy,
                "data-policy": policy,
                "aria-pressed": String(model.policy === policy),
                on: { click: () => choose(ui, { policy }) },
              },
            },
            ui.el("small", {}, String(index + 1).padStart(2, "0")),
            policies[policy].label,
            ui.when(model.policy === policy, () => icon(ui, "arrow", 15)),
          ),
        ),
      ),
    ),
  )

const targetPicker = (ui: Tools, model: Model, buttons: Controls) =>
  ui.el(
    "div",
    { class: "probe-switch", role: "group", "aria-label": "Request target" },
    ...Target.literals.map((target) =>
      buttons.target[target].render({ disabled: model.busy }, () =>
        Button.Root(
          ui,
          buttons.target[target],
          {
            attrs: {
              "data-target": target,
              "aria-pressed": String(model.target === target),
              on: { click: () => choose(ui, { target }) },
            },
          },
          icon(ui, target === "proxy" ? "layers" : "globe", 15),
          targets[target],
        ),
      ),
    ),
  )

const requestOptions = (ui: Tools, model: Model, buttons: Controls) =>
  ui.el(
    "div",
    { class: "probe-request" },
    Bool.match(model.target === "browser", {
      onTrue: () =>
        ModeChoice(ui, {
          name: "Fetch",
          label: "Request mode",
          values: Mode.literals,
          selected: model.mode,
          change: pick(Mode, (mode) => choose(ui, { mode })),
          format: (value) => value,
          disabled: model.busy,
        }),
      onFalse: () =>
        DirectiveChoice(ui, {
          name: "Cache-Control",
          label: "Request mode",
          values: ProxyMode.literals,
          selected: model.directive,
          change: pick(ProxyMode, (directive) => choose(ui, { directive })),
          format: (value) => value,
          disabled: model.busy,
        }),
    }),
    ui.when(model.policy === "vary", () =>
      ui.el(
        "div",
        { class: "probe-switch", role: "group", "aria-label": "Accept-Language" },
        ...Language.literals.map((language) =>
          buttons.language[language].render({ disabled: model.busy }, () =>
            Button.Root(
              ui,
              buttons.language[language],
              {
                attrs: {
                  "aria-pressed": String(model.language === language),
                  on: { click: () => choose(ui, { language }) },
                },
              },
              languages[language],
            ),
          ),
        ),
      ),
    ),
    buttons.once.render({ disabled: model.busy }, () =>
      Button.Root(
        ui,
        buttons.once,
        { attrs: { class: "probe-run", "data-cache-run": "once", on: { click: () => run(ui.state, "once") } } },
        icon(ui, "play", 15),
        "Read",
      ),
    ),
    buttons.twice.render({ disabled: model.busy }, () =>
      Button.Root(
        ui,
        buttons.twice,
        { attrs: { "data-cache-run": "twice", on: { click: () => run(ui.state, "twice") } } },
        "Compare ×2",
      ),
    ),
  )

const request = (ui: Tools, model: Model, buttons: Controls) => {
  const policy = policies[model.policy]
  const version = model.report?.version ?? 1
  const failed = model.report?.failed ?? false
  const action = failed ? "recover" : "fail"
  return ui.el(
    "section",
    { class: "probe-panel probe-controls" },
    ui.el(
      "div",
      { class: "probe-heading" },
      ui.el("h2", {}, icon(ui, "streams"), "Request"),
      targetPicker(ui, model, buttons),
    ),
    ui.el(
      "div",
      { class: "probe-details" },
      ui.el(
        "code",
        {},
        ui.el(
          "span",
          {},
          policy.control ? "Cache-Control: " : model.policy === "expires" ? "Expires: " : "Last-Modified: ",
        ),
        policy.control || (model.policy === "expires" ? "+15 s" : "no explicit expiration"),
        ui.when(model.policy === "vary", () => ui.el("b", {}, " · Vary: Accept-Language")),
        ui.when(model.policy === "modified", () => ui.el("b", {}, " · Last-Modified")),
      ),
      ui.el("p", {}, policy.hint),
      requestOptions(ui, model, buttons),
    ),
    ui.el(
      "div",
      { class: "probe-origin" },
      ui.el(
        "div",
        { class: "probe-health", "data-failed": String(failed) },
        icon(ui, "db", 16),
        "Origin v",
        version,
        ui.el("span", {}, failed ? "Error 503" : "Available"),
      ),
      buttons.publish.render({ disabled: failed || model.busy }, () =>
        Button.Root(
          ui,
          buttons.publish,
          { attrs: { "data-cache-action": "publish", on: { click: () => run(ui.state, "publish") } } },
          icon(ui, "plus", 15),
          "Publish v",
          version + 1,
        ),
      ),
      buttons.origin.render({ disabled: model.busy }, () =>
        Button.Root(
          ui,
          buttons.origin,
          { attrs: { "data-cache-action": action, on: { click: () => run(ui.state, action) } } },
          icon(ui, failed ? "refresh" : "warn", 15),
          failed ? "Restore origin" : "Simulate failure",
        ),
      ),
    ),
    ui.when(Boolean(model.error), () => ui.el("p", { role: "alert" }, model.error)),
  )
}

// Rows come and go with the history, so each keyed row owns its button. A Button draws
// no id of its own, so the rows can share this one.
const ReadButton = Page.component(
  { name: "CacheRead", state: () => Button.local({ id: "cache-read" }) },
  (props: { number: number; selected: boolean; disabled: boolean; focus: () => Effect.Effect<void> }, _, ui) => {
    const read = ui.state.value
    return read.render({ disabled: props.disabled }, () =>
      Button.Root(
        ui,
        read,
        {
          attrs: {
            "aria-label": "Details for read " + props.number,
            "aria-pressed": String(props.selected),
            on: { click: props.focus },
          },
        },
        "#",
        props.number,
      ),
    )
  },
)

type Row = Model["history"][number]
const row = (ui: Tools, item: Row, selected: boolean, disabled: boolean) => {
  const focus = () => ui.state.update((current) => ({ ...current, focus: item.number }))
  return ui.el(
    "tr",
    {
      key: item.number,
      "data-selected": String(selected),
      on: {
        click: (event) => {
          if (!(event.target instanceof HTMLButtonElement)) return focus()
        },
      },
    },
    ui.el("td", {}, ReadButton(ui, { key: item.number, number: item.number, selected, disabled, focus })),
    ui.el(
      "td",
      {},
      policies[item.policy].label,
      ui.el(
        "small",
        {},
        item.target === "proxy" ? "Proxy · " + item.directive : item.mode,
        ui.when(item.policy === "vary", () => ui.text(" · " + item.language.toUpperCase())),
      ),
    ),
    ui.el("td", { "data-cache-value": "origin" }, item.origin?.status ?? "—"),
    ui.el("td", { "data-cache-value": "response" }, item.status),
    ui.el("td", { "data-cache-value": "version" }, item.body ? "v" + item.body.version : "—"),
    ui.el("td", { class: "probe-outcome", "data-error": String(item.status >= 400) }, item.outcome),
    ui.el("td", {}, item.duration.toFixed(1), " ms"),
  )
}

const representation: Record<Row["representation"], string> = {
  new: "New",
  reused: "Reused",
  unobserved: "Insufficient evidence",
}

const detail = (ui: Tools, item: Row) =>
  ui.el(
    "div",
    { class: "probe-inspector" },
    ui.el(
      "h3",
      {},
      "Read #",
      item.number,
      ui.when(item.body !== null, () =>
        ui.el("span", {}, item.body?.station ?? "", " · ", item.body?.signal ?? "", " dBm"),
      ),
    ),
    ui.el(
      "dl",
      {},
      ui.el("dt", {}, "GET"),
      ui.el("dd", {}, item.url),
      ui.el("dt", {}, "Representation"),
      ui.el("dd", { "data-cache-representation": item.representation }, representation[item.representation]),
      ui.when(item.policy === "vary", () =>
        ui.fragment(ui.el("dt", {}, "Accept-Language"), ui.el("dd", {}, item.language)),
      ),
      ui.when(Boolean(item.origin?.tag), () =>
        ui.fragment(ui.el("dt", {}, "If-None-Match"), ui.el("dd", {}, item.origin?.tag ?? "")),
      ),
      ui.when(Boolean(item.origin?.modified), () =>
        ui.fragment(ui.el("dt", {}, "If-Modified-Since"), ui.el("dd", {}, item.origin?.modified ?? "")),
      ),
      ...item.headers.map(([name, value]) => ui.fragment(ui.el("dt", {}, name), ui.el("dd", {}, value))),
    ),
    ui.el(
      "p",
      {},
      "Origin shows the response recorded for this attempt. A dash means the lab couldn’t confirm a request to the origin.",
      ui.when(item.target === "proxy", () =>
        ui.text(" The proxy evaluates x-orbit-policy. The browser receives no-store to isolate that measurement."),
      ),
    ),
  )

const journal = (ui: Tools, model: Model, buttons: Controls) =>
  ui.el(
    "section",
    { class: "probe-panel cache-trace" },
    ui.el(
      "div",
      { class: "probe-heading" },
      ui.el("h2", {}, icon(ui, "waves"), "HTTP log"),
      ui.el(
        "span",
        { role: "status" },
        model.busy
          ? "Reading…"
          : (model.history[0]?.number ?? 0) + " requests · " + (model.report?.reads ?? 0) + " at origin",
      ),
      buttons.reset.render({ disabled: model.busy }, () =>
        Button.Root(
          ui,
          buttons.reset,
          {
            attrs: {
              "data-cache-action": "reset",
              on: {
                click: () =>
                  ui.state.set({
                    ...initial(),
                    policy: model.policy,
                    mode: model.mode,
                    directive: model.directive,
                    language: model.language,
                    target: model.target,
                  }),
              },
            },
          },
          icon(ui, "refresh", 15),
          "Reset",
        ),
      ),
    ),
    ui.when(model.history.length === 0, () =>
      ui.el(
        "div",
        { class: "probe-empty" },
        icon(ui, "streams", 26),
        ui.el("p", {}, "Choose Compare ×2 to compare two reads of the same URL."),
      ),
    ),
    ui.when(model.history.length > 0, () =>
      ui.el(
        "div",
        { class: "probe-table-scroll" },
        ui.el(
          "table",
          { "aria-label": "Last 30 requests" },
          ui.el(
            "thead",
            {},
            ui.el(
              "tr",
              {},
              ...["ID", "Policy", "Origin", "Client", "Version", "Result", "Time"].map((label) =>
                ui.el("th", {}, label),
              ),
            ),
          ),
          ui.el("tbody", {}, ...model.history.map((item) => row(ui, item, model.focus === item.number, model.busy))),
        ),
      ),
    ),
    ui.option(Option.fromUndefinedOr(model.history.find((item) => model.focus === item.number)), (item) =>
      detail(ui, item),
    ),
  )

const Lab = Page.component(
  { name: "CacheExperiments", state: initial },
  ({ buttons }: { buttons: Controls }, _, ui) => {
    const model = ui.state.value
    return ui.el(
      // Each control takes `busy` as its own disabled state. A local control is drawn
      // only with its component, which a fieldset's disabled change would not reach.
      "fieldset",
      {
        class: "cache-lab",
        "aria-busy": String(model.busy),
        "aria-label": "HTTP cache experiments",
      },
      policyList(ui, model, buttons),
      ui.el("div", { class: "probe-main" }, request(ui, model, buttons), journal(ui, model, buttons)),
    )
  },
)

export const CacheLab = Page.component({ name: "CacheLab", state: controls }, (_props, _, ui) =>
  Lab(ui, { buttons: ui.state.value }),
)
