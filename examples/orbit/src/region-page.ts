import { Match, Option } from "effect"
import { Page } from "@adeptus/core/web"
import type { Packet } from "./data"
import { icon } from "./graphics"
import { labHeading } from "./lab-heading"
import { CaseId, patch, probe, source, type Outcome } from "./regions"
import { Group } from "./regions/grouped"
import { Projected } from "./regions/projected"
import { regions, streaming } from "./routes"

const cases = {
  nested: ["Anidadas", "La rama ready de la misión crea otra región. Comprueba en qué fase deja de ser válida."],
  siblings: [
    "Hermanas",
    "Cada recurso tiene una región propia. La página decide su posición y las dos se resuelven por separado.",
  ],
  owned: [
    "Componente con estado",
    "El componente crea la región y su propio contador. Comprueba si el renderer puede registrar la región.",
  ],
  projected: [
    "Región proyectada",
    "La página crea la región y la pasa al componente como slot. El contador pertenece al componente.",
  ],
  grouped: [
    "Revelado conjunto",
    "Dos regiones hermanas bajo un único indicador de espera. CSS las revela al terminar ambas, incluso si una falla.",
  ],
} satisfies Record<CaseId, readonly [string, string]>

const step = (ui: Page.TemplateUI, stage: string, label: string, result: Outcome) =>
  ui.el(
    "details",
    { "data-probe": stage, "data-result": result.ok ? "ok" : result.reason },
    ui.el(
      "summary",
      {},
      ui.el("span", {}, label),
      ui.el("strong", {}, icon(ui, result.ok ? "tick" : "warn", 14), result.ok ? "Aceptado" : result.reason),
    ),
    ui.el("pre", {}, ui.el("code", {}, result.ok ? result.html : result.reason + " · " + result.detail)),
  )

const inspect = (ui: Page.TemplateUI, id: CaseId, childFirst: boolean) => {
  const child = childFirst ? "Ready" : "Loading"
  const initial = probe(id, "Loading", "Loading")
  const dynamic = Option.liftPredicate(initial, (v) => v.ok).pipe(Option.map(() => patch(id, child)))
  const ready = probe(id, "Ready", "Ready")
  return ui.el(
    "section",
    { class: "card region-report" },
    ui.el("h2", {}, icon(ui, "layers"), "Prueba del renderer"),
    ui.el("p", {}, cases[id][1]),
    ui.el(
      "div",
      { class: "steps" },
      step(ui, "first", "Plantilla inicial", initial),
      Option.match(dynamic, {
        onSome: (result) => step(ui, "patch", "Parche tardío", result),
        onNone: () =>
          ui.el("p", { "data-probe": "patch", "data-result": "skipped" }, "Sin parche · no se creó la región"),
      }),
      step(ui, "settled", "Plantilla con datos", ready),
    ),
    ui.el(
      "p",
      { class: "probe-hint" },
      "Abre una fase para ver su salida. Esta prueba usa estados controlados y ejecuta la plantilla en aislamiento, sin montar los casos rechazados en la navegación.",
    ),
  )
}

const sensorView = (ui: Page.TemplateUI, label: string) => {
  const card = (phase: string, value: string) =>
    ui.el(
      "div",
      { "data-live-sensor": label, "data-phase": phase },
      ui.el("span", {}, label),
      ui.el("strong", {}, value),
    )
  return {
    loading: () => card("loading", "Esperando…"),
    ready: (p: Packet) => card("ready", p.reading),
    error: () => card("failed", "Fallo del sensor"),
  }
}

const orders = [
  ["child", "Temperatura primero"],
  ["parent", "Inclinación primero"],
  ["fault", "Fallo térmico"],
] as const
export const regionsView = Page.template(regions, (page, ui) => {
  const id = page.search.example ?? "nested"
  const order = page.search.order ?? "child"
  const run = Number(page.search.run ?? "1")
  const href = (example: CaseId, sequence = order, n = run) =>
    page.href(regions, { search: { example, order: sequence, run: String(n) } })
  const next = (run % 99999999) + 1
  const primary = () => ui.stream(page.resources.mission, sensorView(ui, "Inclinación"))
  const secondary = () => ui.stream(page.resources.reading, sensorView(ui, "Temperatura"))
  const live = Match.value(id).pipe(
    Match.whenOr("owned", "projected", () => Projected(ui, { slot: secondary() })),
    Match.when("grouped", () => Group(ui, primary(), secondary())),
    Match.orElse(() => ui.el("div", { class: "orbit-siblings" }, primary(), secondary())),
  )
  const demo = {
    nested: "Control en vivo · Regiones hermanas",
    siblings: "En vivo · Regiones hermanas",
    owned: "Control en vivo · Región proyectada",
    projected: "En vivo · Región proyectada",
    grouped: "En vivo · Revelado conjunto",
  }[id]
  const detail = Match.value(id).pipe(
    Match.whenOr(
      "owned",
      "projected",
      () => "Pulsa Incrementar durante la espera. El contador debe sobrevivir a la llegada de Temperatura.",
    ),
    Match.when(
      "grouped",
      () => "El grupo oculta las respuestas parciales. En DevTools puedes ver que cada consulta termina por separado.",
    ),
    Match.orElse(
      () => "Cambia el sensor más rápido o provoca un fallo. Solo cambia la región que recibe el resultado.",
    ),
  )
  return ui.el(
    "article",
    { class: "stream-lab", "data-case": id },
    labHeading(ui, "Regiones", page.href(streaming), href(id, order, next)),
    ui.el(
      "div",
      { class: "card mode-picker case-picker" },
      ...CaseId.literals.map((example) =>
        ui.el(
          "a",
          { href: href(example), "data-router-link": example, "aria-current": example === id ? "true" : undefined },
          cases[example][0],
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "region-grid" },
      ui.el(
        "div",
        { class: "experiment-column" },
        inspect(ui, id, order === "child"),
        ui.el(
          "section",
          { class: "card region-live" },
          ui.el("h2", {}, icon(ui, "waves"), demo),
          ui.el("p", {}, detail),
          ui.el(
            "div",
            { class: "reading-order" },
            ...orders.map(([value, label]) =>
              ui.el(
                "a",
                {
                  href: href(id, value, next),
                  "data-router-link": value,
                  "aria-current": value === order ? "true" : undefined,
                },
                label,
              ),
            ),
          ),
          live,
          ui.el("small", {}, "Ejecución ", run, " · Cada cambio de latencia usa una clave nueva."),
        ),
      ),
      ui.el(
        "section",
        { class: "card code-panel" },
        ui.el(
          "h2",
          {},
          ui.el("span", {}, icon(ui, "write", 16), "Código de la prueba"),
          ui.el("code", {}, "regions/", id, ".ts"),
        ),
        ui.el("pre", { tabindex: 0 }, ui.el("code", {}, source[id])),
      ),
    ),
  )
})
