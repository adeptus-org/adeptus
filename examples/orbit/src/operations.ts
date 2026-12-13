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
    const status = { connecting: "Connecting", paused: "Paused", offline: "Reconnecting", online: "Connected" }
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
          channel === "sse" ? "Telemetry · SSE" : "Logbook · WebSocket",
        ),
        ui.el("span", { class: "transport-state" }, ui.el("i", { class: "orb-led" }), status[state]),
      ),
      ui.el(
        "dl",
        { class: "stats" },
        ...Bool.match(channel === "sse", {
          onTrue: () => [
            stat("Sequence", link.sequence),
            stat("Replayed", link.replayed),
            stat("Missed", link.gaps),
          ],
          onFalse: () => [stat("Consoles", link.peers), stat("Channel", "/orbit/ops"), stat("Flow", "Duplex")],
        }),
      ),
      ui.el(
        "div",
        { class: "inline-actions" },
        ui.el(
          "button",
          { class: "orb-btn", on: { click: () => (paused ? live.resume(channel) : live.pause(channel)) } },
          icon(ui, paused ? "play" : "pause", 14),
          paused ? "Resume" : "Pause",
        ),
        ui.el(
          "button",
          { class: "orb-btn", disabled: state !== "online", on: { click: () => live.drop(channel) } },
          icon(ui, "bolt", 15),
          "Simulate disconnect",
        ),
      ),
      ui.el(
        "p",
        {},
        channel === "sse"
          ? "One packet per second. When you reconnect, the server replays up to 12 missed packets."
          : "Open another tab to try concurrent edits. A disconnect forces the client to reconnect and sync.",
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
        ui.el("h2", {}, "Mission note"),
        ui.el("code", { "data-version": shared.version }, "v", shared.version),
      ),
      ui.el("p", { class: "current-note" }, shared.note || "No instructions for this shift."),
      Option.match(ui.state.value, {
        onNone: () =>
          ui.el("button", { class: "orb-btn primary", on: { click: start } }, icon(ui, "write"), "Edit note"),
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
            ui.el("label", { for: "mission-note" }, "Editing v", base),
            ui.el(
              "textarea",
              { id: "mission-note", name: "note", maxlength: 180, rows: 3, placeholder: "Enter an instruction…" },
              original,
            ),
            ui.when(shared.version !== base, () =>
              ui.el("p", { class: "revision" }, "A newer version is available. Load it before continuing."),
            ),
            ui.el(
              "div",
              { class: "inline-actions" },
              ui.el("button", { type: "submit", class: "orb-btn primary" }, icon(ui, "send", 14), "Save"),
              ui.when(shared.version !== base, () =>
                ui.el("button", { type: "button", class: "orb-btn", on: { click: start } }, "Load v", shared.version),
              ),
              ui.el(
                "button",
                { type: "button", class: "text-btn", on: { click: () => ui.state.set(Option.none()) } },
                "Close",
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
      ui.el("h2", {}, "Shared activity"),
      ui.when(!shared.events.length, () => ui.el("p", {}, "Saved edits will appear here.")),
      ui.el(
        "ol",
        {},
        ...shared.events.map((event) =>
          ui.el(
            "li",
            { key: event.version },
            ui.el("code", {}, "v", event.version),
            ui.el("time", {}, utc(event.at), " UTC"),
            ui.el("p", {}, event.text || "Note deleted"),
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
      "Operations",
      "Each tab acts as a console. All consoles share the logbook until the server restarts.",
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
      "Open another console",
      icon(ui, "arrow"),
    ),
  ),
)
