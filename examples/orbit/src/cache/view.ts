import { Boolean as Bool, Effect, Option, Schema } from "effect"
import { Page } from "@adeptus/core/web"
import { icon } from "../graphics"
import { Language, Mode, Policy, ProxyMode, Target, policies } from "./catalog"
import { initial, run, type Model, type Settings } from "./client"

type Tools = Page.TemplateUI & { readonly state: Page.LocalState<Model> }
const choose = (ui: Tools, selection: Partial<Settings>) =>
  ui.state.update((model) => ({ ...model, ...selection, error: "" }))

const policyList = (ui: Tools, model: Model) =>
  ui.el(
    "aside",
    { class: "probe-panel probe-catalog", "aria-label": "Política de respuesta" },
    ui.el("h2", {}, icon(ui, "layers"), "Políticas de respuesta"),
    select(
      ui,
      "Política",
      Policy,
      model.policy,
      (policy) => choose(ui, { policy }),
      "Política de respuesta",
      (id) => policies[id].label,
    ),
    ui.el(
      "div",
      { class: "probe-options" },
      ...Policy.literals.map((policy, index) =>
        ui.el(
          "button",
          {
            type: "button",
            key: policy,
            "data-policy": policy,
            "aria-pressed": String(model.policy === policy),
            on: { click: () => choose(ui, { policy }) },
          },
          ui.el("small", {}, String(index + 1).padStart(2, "0")),
          policies[policy].label,
          ui.when(model.policy === policy, () => icon(ui, "arrow", 15)),
        ),
      ),
    ),
  )

const targets = { proxy: "Proxy compartido", browser: "Navegador" }
const targetPicker = (ui: Tools, model: Model) =>
  ui.el(
    "div",
    { class: "probe-switch", role: "group", "aria-label": "Destino de la consulta" },
    ...Target.literals.map((target) =>
      ui.el(
        "button",
        {
          type: "button",
          "data-target": target,
          "aria-pressed": String(model.target === target),
          on: { click: () => choose(ui, { target }) },
        },
        icon(ui, target === "proxy" ? "layers" : "globe", 15),
        targets[target],
      ),
    ),
  )

const select = <const A extends readonly string[]>(
  ui: Tools,
  name: string,
  values: Schema.Literals<A>,
  selected: A[number],
  change: (next: A[number]) => Effect.Effect<void>,
  label = "Modo de solicitud",
  format: (value: A[number]) => string = (value) => value,
) =>
  ui.el(
    "label",
    {},
    name,
    ui.el(
      "select",
      {
        "aria-label": label,
        on: {
          change: (event) => {
            const input = event.currentTarget
            return Option.match(
              Schema.decodeUnknownOption(values)(input instanceof HTMLSelectElement ? input.value : null),
              {
                onNone: () => Effect.void,
                onSome: change,
              },
            )
          },
        },
      },
      ...values.literals.map((value) => ui.el("option", { selected: value === selected, value }, format(value))),
    ),
  )

const requestOptions = (ui: Tools, model: Model) =>
  ui.el(
    "div",
    { class: "probe-request" },
    Bool.match(model.target === "browser", {
      onTrue: () => select(ui, "Fetch", Mode, model.mode, (mode) => choose(ui, { mode })),
      onFalse: () => select(ui, "Cache-Control", ProxyMode, model.directive, (directive) => choose(ui, { directive })),
    }),
    ui.when(model.policy === "vary", () =>
      ui.el(
        "div",
        { class: "probe-switch", role: "group", "aria-label": "Accept-Language" },
        ...Language.literals.map((language) =>
          ui.el(
            "button",
            {
              type: "button",
              "aria-pressed": String(model.language === language),
              on: { click: () => choose(ui, { language }) },
            },
            language.toUpperCase(),
          ),
        ),
      ),
    ),
    ui.el(
      "button",
      {
        type: "button",
        class: "probe-run",
        "data-cache-run": "once",
        on: { click: () => run(ui.state, "once") },
      },
      icon(ui, "play", 15),
      "Consultar",
    ),
    ui.el(
      "button",
      {
        type: "button",
        "data-cache-run": "twice",
        on: { click: () => run(ui.state, "twice") },
      },
      "Comparar ×2",
    ),
  )

const controls = (ui: Tools, model: Model) => {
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
      ui.el("h2", {}, icon(ui, "streams"), "Solicitud"),
      targetPicker(ui, model),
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
        policy.control || (model.policy === "expires" ? "+15 s" : "sin vencimiento explícito"),
        ui.when(model.policy === "vary", () => ui.el("b", {}, " · Vary: Accept-Language")),
        ui.when(model.policy === "modified", () => ui.el("b", {}, " · Last-Modified")),
      ),
      ui.el("p", {}, policy.hint),
      requestOptions(ui, model),
    ),
    ui.el(
      "div",
      { class: "probe-origin" },
      ui.el(
        "div",
        { class: "probe-health", "data-failed": String(failed) },
        icon(ui, "db", 16),
        "Origen v",
        version,
        ui.el("span", {}, failed ? "Error 503" : "Disponible"),
      ),
      ui.el(
        "button",
        {
          type: "button",
          "data-cache-action": "publish",
          disabled: failed,
          on: { click: () => run(ui.state, "publish") },
        },
        icon(ui, "plus", 15),
        "Publicar v",
        version + 1,
      ),
      ui.el(
        "button",
        {
          type: "button",
          "data-cache-action": action,
          on: { click: () => run(ui.state, action) },
        },
        icon(ui, failed ? "refresh" : "warn", 15),
        failed ? "Restaurar origen" : "Simular fallo",
      ),
    ),
    ui.when(Boolean(model.error), () => ui.el("p", { role: "alert" }, model.error)),
  )
}

type Row = Model["history"][number]
const row = (ui: Tools, item: Row, selected: boolean) => {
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
    ui.el(
      "td",
      {},
      ui.el(
        "button",
        {
          type: "button",
          "aria-label": "Detalles de lectura " + item.number,
          "aria-pressed": String(selected),
          on: { click: focus },
        },
        "#",
        item.number,
      ),
    ),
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
  new: "Nueva",
  reused: "Reutilizada",
  unobserved: "Sin evidencia suficiente",
}

const detail = (ui: Tools, item: Row) =>
  ui.el(
    "div",
    { class: "probe-inspector" },
    ui.el(
      "h3",
      {},
      "Lectura #",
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
      ui.el("dt", {}, "Representación"),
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
      "Origen muestra la respuesta registrada para este intento. Un guion indica que no se pudo confirmar una petición al origen.",
      ui.when(item.target === "proxy", () =>
        ui.text(" El proxy evalúa x-orbit-policy. El navegador recibe no-store para aislar esa medición."),
      ),
    ),
  )

const journal = (ui: Tools, model: Model) =>
  ui.el(
    "section",
    { class: "probe-panel cache-trace" },
    ui.el(
      "div",
      { class: "probe-heading" },
      ui.el("h2", {}, icon(ui, "waves"), "Registro HTTP"),
      ui.el(
        "span",
        { role: "status" },
        model.busy
          ? "Consultando…"
          : (model.history[0]?.number ?? 0) + " consultas · " + (model.report?.reads ?? 0) + " en origen",
      ),
      ui.el(
        "button",
        {
          type: "button",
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
        icon(ui, "refresh", 15),
        "Reiniciar",
      ),
    ),
    ui.when(model.history.length === 0, () =>
      ui.el(
        "div",
        { class: "probe-empty" },
        icon(ui, "streams", 26),
        ui.el("p", {}, "Pulsa «Comparar ×2» para contrastar dos lecturas de la misma URL."),
      ),
    ),
    ui.when(model.history.length > 0, () =>
      ui.el(
        "div",
        { class: "probe-table-scroll" },
        ui.el(
          "table",
          { "aria-label": "Últimas 30 consultas" },
          ui.el(
            "thead",
            {},
            ui.el(
              "tr",
              {},
              ...["ID", "Política", "Origen", "Cliente", "Versión", "Resultado", "Tiempo"].map((label) =>
                ui.el("th", {}, label),
              ),
            ),
          ),
          ui.el("tbody", {}, ...model.history.map((item) => row(ui, item, model.focus === item.number))),
        ),
      ),
    ),
    ui.option(Option.fromUndefinedOr(model.history.find((item) => model.focus === item.number)), (item) =>
      detail(ui, item),
    ),
  )

export const CacheLab = Page.component({ name: "CacheLab", state: initial }, (_props, _, ui) => {
  const model = ui.state.value
  return ui.el(
    "fieldset",
    {
      class: "cache-lab",
      disabled: model.busy,
      "aria-busy": String(model.busy),
      "aria-label": "Pruebas de caché HTTP",
    },
    policyList(ui, model),
    ui.el("div", { class: "probe-main" }, controls(ui, model), journal(ui, model)),
  )
})
