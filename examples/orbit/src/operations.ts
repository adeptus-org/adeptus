import { Boolean as Bool, Option, Predicate } from "effect"
import { Page } from "@adeptus/core/web"
import { OrbitLive, type Channel } from "./live"
import { icon, utc } from "./graphics"
import { operations } from "./routes"
import { heading } from "./shell"

const ChannelCard = Page.component(
  {
    name: "Transport",
    uses: { live: OrbitLive },
    follows: ({ live }) => ({ link: live.link }),
  },
  ({ channel }: { channel: Channel }, { live }, ui, { link }) => {
    const state = link[channel]
    const paused = state === "paused"
    const status = { connecting: "Conectando", paused: "En pausa", offline: "Reconectando", online: "Conectado" }
    const stat = (label: string, value: string | number) =>
      ui.el("div", {}, ui.el("dt", {}, label), ui.el("dd", { "data-stat": label }, value))
    return ui.el(
      "section",
      { class: "card channel", "data-channel": channel, "data-state": state },
      ui.el(
        "div",
        { class: "card-header" },
        ui.el(
          "h2",
          {},
          icon(ui, channel === "sse" ? "signal" : "write"),
          channel === "sse" ? "Telemetría · SSE" : "Bitácora · WebSocket",
        ),
        ui.el("span", { class: "transport-state" }, ui.el("i", { class: "orb-led" }), status[state]),
      ),
      ui.el(
        "dl",
        { class: "stats" },
        ...Bool.match(channel === "sse", {
          onTrue: () => [
            stat("Secuencia", link.sequence),
            stat("Recuperadas", link.replayed),
            stat("Perdidas", link.gaps),
          ],
          onFalse: () => [stat("Consolas", link.peers), stat("Canal", "/orbit/ops"), stat("Flujo", "Dúplex")],
        }),
      ),
      ui.el(
        "div",
        { class: "inline-actions" },
        ui.el(
          "button",
          { class: "orb-btn", on: { click: () => (paused ? live.resume(channel) : live.pause(channel)) } },
          icon(ui, paused ? "play" : "pause", 14),
          paused ? "Reanudar" : "Pausar",
        ),
        ui.el(
          "button",
          { class: "orb-btn", disabled: state !== "online", on: { click: () => live.drop(channel) } },
          icon(ui, "bolt", 15),
          "Simular corte",
        ),
      ),
      ui.el(
        "p",
        {},
        channel === "sse"
          ? "Un paquete por segundo. Al volver, se recuperan hasta 12 paquetes de la ventana de emisión."
          : "Abre otra pestaña para probar cambios simultáneos. Un corte fuerza la reconexión y la resincronización.",
      ),
    )
  },
)

const Note = Page.component(
  {
    name: "MissionNote",
    uses: { live: OrbitLive },
    follows: ({ live }) => ({ shared: live.shared, feedback: live.feedback, lastSaved: live.lastSaved }),
    state: () => Option.none<{ base: number; original: string }>(),
  },
  (_, { live }, ui, { shared, feedback, lastSaved }) => {
    const start = () => ui.state.set(Option.some({ base: shared.version, original: shared.note }))
    return ui.el(
      "section",
      { class: "card note" },
      ui.el(
        "div",
        { class: "card-header" },
        ui.el("h2", {}, "Nota de misión"),
        ui.el("code", { "data-version": shared.version }, "v", shared.version),
      ),
      ui.el("p", { class: "current-note" }, shared.note || "Sin instrucciones para este turno."),
      Option.match(ui.state.value, {
        onNone: () =>
          ui.el("button", { class: "orb-btn primary", on: { click: start } }, icon(ui, "write"), "Editar nota"),
        onSome: ({ base: initial, original }) => {
          // Acknowledging our own edit advances the version without replacing
          // the native textarea. A different console's edit must not do so.
          const base = Math.max(initial, lastSaved)
          return ui.el(
            "form",
            {
              key: initial,
              on: {
                submit: (event) => {
                  event.preventDefault()
                  if (event.currentTarget instanceof HTMLFormElement) {
                    const value = new FormData(event.currentTarget).get("note")
                    if (Predicate.isString(value)) return live.save(value, base)
                  }
                },
              },
            },
            ui.el("label", { for: "mission-note" }, "Edición sobre v", base),
            ui.el(
              "textarea",
              { id: "mission-note", name: "note", maxlength: 180, rows: 3, placeholder: "Escribe una instrucción…" },
              original,
            ),
            ui.when(shared.version !== base, () =>
              ui.el("p", { class: "revision" }, "Hay una nueva versión. Cárgala antes de seguir editando."),
            ),
            ui.el(
              "div",
              { class: "inline-actions" },
              ui.el("button", { type: "submit", class: "orb-btn primary" }, icon(ui, "send", 14), "Guardar"),
              ui.when(shared.version !== base, () =>
                ui.el("button", { type: "button", class: "orb-btn", on: { click: start } }, "Cargar v", shared.version),
              ),
              ui.el(
                "button",
                { type: "button", class: "text-btn", on: { click: () => ui.state.set(Option.none()) } },
                "Cerrar",
              ),
            ),
          )
        },
      }),
      ui.el("p", { role: "status", class: "feedback" }, feedback),
    )
  },
)

const Log = Page.component(
  {
    name: "RevisionLog",
    uses: { live: OrbitLive },
    follows: ({ live }) => ({ shared: live.shared }),
  },
  (_, __, ui, { shared }) =>
    ui.el(
      "section",
      { class: "card log" },
      ui.el("h2", {}, "Actividad compartida"),
      ui.when(!shared.events.length, () => ui.el("p", {}, "Las ediciones aceptadas aparecerán aquí.")),
      ui.el(
        "ol",
        {},
        ...shared.events.map((event) =>
          ui.el(
            "li",
            { key: event.version },
            ui.el("code", {}, "v", event.version),
            ui.el("time", {}, utc(event.at), " UTC"),
            ui.el("p", {}, event.text || "Nota borrada"),
          ),
        ),
      ),
    ),
)

export const operationsView = Page.template(operations, (page, ui) =>
  ui.el(
    "article",
    {},
    heading(
      ui,
      "Operaciones",
      "Cada pestaña funciona como una consola. La bitácora se comparte hasta que se reinicie el servidor.",
    ),
    ui.el(
      "div",
      { class: "ops-grid" },
      ChannelCard(ui, { channel: "sse" }),
      ChannelCard(ui, { channel: "ws" }),
      Note(ui, {}),
      Log(ui, {}),
    ),
    ui.el(
      "a",
      { class: "new-tab", href: page.href(operations), target: "_blank", rel: "noopener" },
      "Abrir otra consola",
      icon(ui, "arrow"),
    ),
  ),
)
