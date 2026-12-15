import { Boolean as Bool, type Effect, Match, Option } from "effect"
import { Page } from "@adeptus/core/web"
import type { Child, TemplateUI } from "@adeptus/core/renderer/template"
import {
  stateAtCommit,
  type Attempt,
  type Commit,
  type Connection,
  type ConnectionModel,
  type TransportRecord,
} from "../Connections"
import { DevtoolsStore } from "../Store"
import {
  channelIcon,
  durationLabel,
  phases,
  protocolName,
  sequenceLabel,
  stateLabel,
  timestamp,
  utcLabel,
} from "./ConnectionLabels"
import { type IconName, svgIcon } from "./Icons"

interface InspectorProps {
  readonly model: ConnectionModel
  readonly channel: Connection | undefined
  readonly record: TransportRecord | undefined
  readonly selectedCommit: Commit | undefined
  readonly onRecord: (record: TransportRecord) => Effect.Effect<void>
  readonly onChannel: (channel: Connection) => Effect.Effect<void>
  readonly onNavigation: (commit: Commit) => Effect.Effect<void>
  readonly onLive: () => Effect.Effect<void>
}

type Field = readonly [label: string, value: string | number | undefined, tone?: string]

const duration = (ms: number | undefined) =>
  Option.match(Option.fromUndefinedOr(ms), {
    onSome: durationLabel,
    onNone: () => "—",
  })
const received = (messages: number | undefined) =>
  Option.match(Option.fromUndefinedOr(messages), {
    onSome: (count) => `${count} received`,
    onNone: () => "—",
  })
const inWindows = ({ messages, windows }: Attempt | Connection) =>
  Option.match(Option.fromUndefinedOr(messages), {
    onSome: (count) =>
      `${count} in ${windows.length} ${Bool.match(windows.length === 1, { onTrue: () => "window", onFalse: () => "windows" })}`,
    onNone: () => "—",
  })

const fields = (ui: TemplateUI, ...rows: Field[]) =>
  ui.el(
    "dl",
    { class: "ci-fields" },
    ...rows.flatMap(([label, value, tone]) => [
      ui.el("dt", {}, label),
      ui.el("dd", { "data-tone": tone, "data-empty": String(value === undefined) }, value ?? "—"),
    ]),
  )

const section = (ui: TemplateUI, title: Child, ...contents: Child[]) =>
  ui.el("section", { class: "ci-section" }, ui.el("h4", {}, title), ...contents)

const action = (ui: TemplateUI, label: string, click: () => Effect.Effect<void>, icon: IconName = "forward") =>
  ui.el("button", { type: "button", class: "ci-action", on: { click } }, label, svgIcon(ui, icon, 13))

const note = (ui: TemplateUI, text: string) => ui.el("p", { class: "ci-note" }, text)
const noMeasurement = (ui: TemplateUI) => note(ui, "—  No measurement recorded.")

const channelBadge = (ui: TemplateUI, channel: Connection) =>
  ui.el(
    "span",
    {
      class: "ci-channel",
      "data-transport": channel.transport,
      title: `${channel.route} · scope #${channel.scopeId}`,
    },
    svgIcon(ui, channelIcon(channel), 17),
    ui.el("strong", {}, protocolName(channel)),
    `#${channel.channelId}`,
  )

const channelTitle = (ui: TemplateUI, channel: Connection) =>
  ui.el(
    "span",
    { class: "ci-head" },
    channelBadge(ui, channel),
    ui.el("span", { class: "ci-state", "data-state": channel.state }, stateLabel(channel.state)),
  )

const commitDetails = (ui: TemplateUI, props: InspectorProps, commit: Commit, dock: boolean) =>
  ui.fragment(
    ui.el(
      "div",
      { class: "ci-head", "data-tone": "accent" },
      svgIcon(ui, "navigate", 17),
      ui.el("strong", {}, `At commit #${commit.navigation}`),
      ui.el("span", { class: "ci-at" }, timestamp(props.model, commit.at)),
    ),
    ui.el("strong", { class: "ci-href" }, commit.href ?? "—"),
    ui.el(
      "div",
      { class: "ci-commit" },
      ui.el("span", { class: "ci-state", "data-state": commit.screen }, commit.screen ?? "Committed"),
      ui.option(Option.fromUndefinedOr(commit.durationMs), (ms) =>
        ui.el("span", {}, `Committed in ${durationLabel(ms)}`),
      ),
    ),
    ...props.model.channels.map((channel) =>
      section(
        ui,
        channelTitle(ui, channel),
        fields(ui, ["Time to open", duration(channel.attempts.at(-1)?.timeToOpenMs)], ["Received", inWindows(channel)]),
        ui.when(!dock, () =>
          fields(
            ui,
            ["Replayed", channel.replayed],
            [
              "Last window end",
              Option.getOrUndefined(
                Option.map(Option.fromUndefinedOr(channel.windows.at(-1)), (w) => timestamp(props.model, w.at)),
              ),
            ],
            ["Reconnects", channel.reconnects],
          ),
        ),
      ),
    ),
    ui.when(props.model.channels.length === 0, () => note(ui, "No channels recorded by this commit.")),
    ui.when(!dock, () =>
      ui.fragment(note(ui, "Counts include only activity windows reported by the selected commit."), noMeasurement(ui)),
    ),
    ui.el(
      "div",
      { class: "ci-footer" },
      action(ui, "Open Navigation", () => props.onNavigation(commit), "popout"),
      action(ui, "Return to live", props.onLive, "last"),
    ),
  )

const waiting = (ui: TemplateUI, channel: Connection, dock: boolean) =>
  ui.fragment(
    section(ui, "Mount", fields(ui, ["Route", channel.route], ["Scope ID", channel.scopeId])),
    section(
      ui,
      "Channel",
      fields(
        ui,
        ["Transport", channel.transport, channel.transport],
        ["Channel ID", channel.channelId],
        ["Current attempt", channel.attempts.at(-1)?.attempt],
        ["Reconnects", channel.reconnects],
      ),
    ),
    ui.el(
      "div",
      { class: "ci-section" },
      ui.when(!dock, () =>
        ui.fragment(
          ui.el("h4", {}, "Activity"),
          fields(ui, ["Messages", channel.messages], ["Replay", channel.replayed], ["Sequence range", undefined]),
        ),
      ),
      note(
        ui,
        Bool.match(channel.partial || channel.state === "closed", {
          onTrue: () => "No activity window in the retained history.",
          onFalse: () => "No activity window has been reported yet.",
        }),
      ),
    ),
  )

const metric = (ui: TemplateUI, name: string, value: number | undefined, tone = "") =>
  ui.el(
    "div",
    {},
    name,
    ui.el("strong", { "data-tone": tone, "data-empty": String(value === undefined) }, value ?? "—"),
  )

const summary = (ui: TemplateUI, channel: Connection) =>
  ui.fragment(
    ui.el(
      "div",
      { class: "ci-metrics" },
      metric(
        ui,
        Bool.match(channel.partial, { onTrue: () => "Retained", onFalse: () => "Received" }),
        channel.messages,
      ),
      metric(ui, "Replayed", channel.replayed, "good"),
      metric(ui, "Missing", channel.missing, "warn"),
    ),
    ui.option(
      Option.all({
        total: Option.fromUndefinedOr(channel.messages),
        replayed: Option.fromUndefinedOr(channel.replayed),
      }).pipe(Option.filter(({ total, replayed }) => total > 0 && replayed <= total)),
      ({ total, replayed }) =>
        ui.el(
          "div",
          { class: "ci-share" },
          ui.el(
            "div",
            { class: "ci-track", "aria-hidden": "true" },
            ui.el("span", { style: `width:${((total - replayed) / total) * 100}%` }),
          ),
          ui.el(
            "div",
            { class: "ci-legend" },
            ui.el("span", {}, `${total - replayed} not replayed`),
            ui.el("span", { "data-tone": "good" }, `${replayed} of ${total} replayed`),
          ),
        ),
    ),
  )

const attemptDetails = (ui: TemplateUI, props: InspectorProps, attempt: Attempt) =>
  section(
    ui,
    `Attempt ${attempt.attempt}`,
    fields(
      ui,
      ...Option.toArray(Option.fromUndefinedOr(attempt.retryMs)).map(
        (ms) => ["Closed to retry", durationLabel(ms)] as const,
      ),
      ["Time to open", duration(attempt.timeToOpenMs)],
      ["Time open", duration(attempt.openMs)],
      ["Received", inWindows(attempt)],
      [
        "Replayed",
        Match.value(attempt).pipe(
          Match.when({ messages: Match.number, replayed: Match.number }, (a) =>
            Bool.match(a.replayed > 0, { onTrue: () => `${a.replayed} of ${a.messages}`, onFalse: () => 0 }),
          ),
          Match.orElse((a) => a.replayed),
        ),
        "good",
      ],
    ),
    ui.option(Option.fromUndefinedOr(attempt.windows.find((w) => (w.replayed ?? 0) > 0)), (window) =>
      action(ui, "Inspect replay", () => props.onRecord(window)),
    ),
  )

const channelDetails = (ui: TemplateUI, props: InspectorProps, channel: Connection, dock: boolean) => {
  const siblings = props.model.channels.filter(
    (other) => other.mountKey === channel.mountKey && other.key !== channel.key,
  )
  const latest = channel.attempts.at(-1)
  const gaps = channel.records.filter((r) => r.phase === "gap")
  return ui.fragment(
    channelTitle(ui, channel),
    Bool.match(channel.windows.length === 0, {
      onTrue: () => waiting(ui, channel, dock),
      onFalse: () => summary(ui, channel),
    }),
    ...gaps.map((gap) =>
      section(
        ui,
        "Sequence gap",
        ui.el("strong", { class: "ci-range", "data-tone": "warn" }, sequenceLabel(gap)),
        note(ui, `${gap.missing ?? "—"} missing at receipt`),
        action(ui, "Inspect gap", () => props.onRecord(gap)),
      ),
    ),
    ui.when(channel.windows.length > 0, () =>
      Bool.match(dock, {
        onTrue: () =>
          ui.fragment(
            ui.option(
              Option.filter(Option.fromUndefinedOr(latest), () => gaps.length === 0),
              (attempt) =>
                section(
                  ui,
                  `Attempt ${attempt.attempt}`,
                  fields(
                    ui,
                    ["Time to open", duration(attempt.timeToOpenMs)],
                    ["Time open", duration(attempt.openMs)],
                    ["Received", inWindows(attempt)],
                  ),
                ),
            ),
            ui.el(
              "div",
              { class: "ci-footer" },
              fields(ui, ["Closed to retry", duration(latest?.retryMs)], ["Idle between messages", undefined]),
            ),
          ),
        onFalse: () =>
          ui.fragment(
            ...channel.attempts.map((attempt) => attemptDetails(ui, props, attempt)),
            ui.el("div", { class: "ci-section" }, fields(ui, ["Idle between messages", undefined]), noMeasurement(ui)),
          ),
      }),
    ),
    ui.when(
      siblings.length > 0 &&
        (channel.windows.length === 0 || siblings.some((other) => channel.transport === other.transport)),
      () =>
        section(
          ui,
          "Same mount",
          ...siblings.map((sibling) =>
            ui.el(
              "div",
              { class: "ci-sibling" },
              channelBadge(ui, sibling),
              action(ui, "Inspect channel", () => props.onChannel(sibling), "popout"),
            ),
          ),
        ),
    ),
  )
}

const recordTitle = (
  ui: TemplateUI,
  props: InspectorProps,
  record: TransportRecord,
  tone: string,
  label: string = phases[record.phase][1],
) =>
  ui.el(
    "div",
    { class: "ci-head", "data-tone": tone },
    svgIcon(ui, phases[record.phase][0], 17),
    ui.el("strong", {}, label),
    ui.el("span", { class: "ci-at" }, timestamp(props.model, record.at)),
  )

const recordTiming = (ui: TemplateUI, attempt: Attempt, phase: TransportRecord["phase"]) =>
  fields(
    ui,
    ...Option.toArray(Option.liftPredicate(attempt, (a) => a.attempt > 1 && phase !== "reconnecting")).map(
      (a) => ["Closed to retry", duration(a.retryMs)] as const,
    ),
    ["Time to open", duration(attempt.timeToOpenMs)],
    ["Time open", duration(attempt.openMs)],
    ["Idle between messages", undefined],
    ...Option.toArray(Option.liftPredicate(phase, (p) => p === "reconnecting" || p === "closed")).map(
      () => ["Close reason", undefined] as const,
    ),
  )

const windowDetails = (
  ui: TemplateUI,
  props: InspectorProps,
  channel: Connection,
  attempt: Attempt,
  record: TransportRecord,
  dock: boolean,
) => {
  const gap = record.phase === "gap"
  const replay = (record.replayed ?? 0) > 0
  const { tone, label, value } = Match.value({ gap, replay }).pipe(
    Match.when({ gap: true }, () => ({
      tone: "warn",
      label: phases.gap[1],
      value: `${record.missing ?? "—"} missing`,
    })),
    Match.when({ replay: true }, () => ({
      tone: "good",
      label: "Replay window",
      value: `${record.replayed} of ${record.messages ?? "—"} replayed`,
    })),
    Match.orElse(() => ({ tone: channel.transport, label: "Activity window", value: received(record.messages) })),
  )
  const previous = channel.windows.findLast((w) => w.index < record.index)
  const next = attempt.windows.find((w) => w.index > record.index)
  const preceding = attempt.records.findLast(
    (r) => r.index < record.index && r.phase === "gap" && r.index > (previous?.index ?? -1),
  )
  const jump = Bool.match(gap, {
    onTrue: () =>
      ui.option(Option.fromUndefinedOr(next), (w) =>
        action(
          ui,
          Bool.match((w.replayed ?? 0) > 0, {
            onTrue: () => "Inspect replay window",
            onFalse: () => "Inspect activity window",
          }),
          () => props.onRecord(w),
        ),
      ),
    onFalse: () =>
      ui.option(Option.fromUndefinedOr(preceding), (g) => action(ui, "Inspect preceding gap", () => props.onRecord(g))),
  })
  return ui.fragment(
    recordTitle(ui, props, record, tone, label),
    ui.el(
      "div",
      { class: "ci-value" },
      ui.el("strong", { "data-tone": tone }, value),
      ui.when(record.firstSequence !== undefined, () => ui.el("div", { class: "ci-range" }, sequenceLabel(record))),
      ui.when(gap, () => note(ui, "Missing at receipt. A later replay may fill this range.")),
      ui.when(replay, () => note(ui, "These messages are included in the received count.")),
    ),
    Bool.match(gap, {
      onTrue: () =>
        section(
          ui,
          "Sequence context",
          fields(
            ui,
            // A gap can occur inside a window before the observer flushes it.
            // Only report neighbors whose ordinals were actually captured.
            [
              "Previous sequence",
              Option.getOrUndefined(
                Option.filter(Option.fromUndefinedOr(previous?.lastSequence), (n) => n + 1 === record.firstSequence),
              ),
            ],
            [
              "Next sequence",
              Option.getOrUndefined(
                Option.filter(Option.fromUndefinedOr(next?.firstSequence), (n) => n - 1 === record.lastSequence),
              ),
            ],
            ["Missing at receipt", record.missing, "warn"],
          ),
        ),
      onFalse: () =>
        section(
          ui,
          "Activity",
          fields(
            ui,
            ["Received in window", record.messages],
            ["Window duration", duration(record.elapsedMs)],
            ["Replayed", record.replayed, "good"],
          ),
        ),
    }),
    Bool.match(dock, {
      onTrue: () =>
        ui.fragment(
          ui.el(
            "div",
            { class: "ci-section" },
            fields(
              ui,
              [
                "Channel total",
                Bool.match(channel.partial, { onTrue: () => "—", onFalse: () => received(channel.messages) }),
              ],
              [`Attempt ${attempt.attempt}`, received(attempt.messages), "good"],
            ),
          ),
          ui.el("div", { class: "ci-footer" }, jump),
        ),
      onFalse: () =>
        ui.fragment(
          jump,
          section(ui, "Attempt timing", recordTiming(ui, attempt, record.phase)),
          noMeasurement(ui),
          section(
            ui,
            "Journal record",
            fields(ui, ["Event", record._tag], ["Phase", record.phase], ["Recorded at", `${utcLabel(record.at)} UTC`]),
          ),
        ),
    }),
  )
}

const lifecycleDetails = (
  ui: TemplateUI,
  props: InspectorProps,
  channel: Connection,
  attempt: Attempt,
  record: TransportRecord,
  dock: boolean,
) => {
  const commit = props.model.commits.findLast((c) => c.origin === channel.origin && c.index <= record.index)
  return ui.fragment(
    recordTitle(ui, props, record, "accent"),
    ui.when(record.phase === "reconnecting", () =>
      ui.el(
        "div",
        { class: "ci-value" },
        ui.el("strong", { "data-tone": channel.transport }, duration(attempt.retryMs)),
        note(ui, "From the previous close to the retry"),
      ),
    ),
    section(ui, `Attempt ${attempt.attempt}`, recordTiming(ui, attempt, record.phase)),
    Bool.match(dock, {
      onTrue: () => fields(ui, ["Received", inWindows(attempt)]),
      onFalse: () =>
        section(
          ui,
          Bool.match(channel.partial, { onTrue: () => "Retained activity", onFalse: () => "Channel totals" }),
          fields(
            ui,
            ["Received", inWindows(channel)],
            ["Replayed", channel.replayed],
            ["Missing", channel.missing],
            ["Last window range", sequenceLabel(channel.windows.at(-1) ?? record)],
          ),
        ),
    }),
    noMeasurement(ui),
    ui.option(Option.fromUndefinedOr(commit), (c) => {
      const state = Match.value(stateAtCommit(channel, c)).pipe(
        Match.when("not-started", () => "Not started"),
        Match.orElse(stateLabel),
      )
      const open = action(ui, "Open Navigation", () => props.onNavigation(c), "popout")
      return Bool.match(dock, {
        onTrue: () => ui.el("div", { class: "ci-footer" }, `${state} at commit #${c.navigation}`, open),
        onFalse: () =>
          section(
            ui,
            "Last navigation",
            fields(ui, [`Commit #${c.navigation}`, c.href], ["State at commit", state]),
            open,
          ),
      })
    }),
  )
}

const details = (ui: TemplateUI, props: InspectorProps, dock: boolean) =>
  Option.match(Option.fromUndefinedOr(props.selectedCommit), {
    onSome: (commit) => commitDetails(ui, props, commit, dock),
    onNone: () =>
      Option.match(Option.fromUndefinedOr(props.channel), {
        onNone: () => note(ui, "Select a channel or commit to inspect its activity."),
        onSome: (channel) =>
          Option.match(
            Option.fromUndefinedOr(props.record).pipe(
              Option.flatMap((record) =>
                Option.map(
                  Option.fromUndefinedOr(channel.attempts.find((a) => a.attempt === record.attempt)),
                  (attempt) => ({ record, attempt }),
                ),
              ),
            ),
            {
              onNone: () => channelDetails(ui, props, channel, dock),
              onSome: ({ record, attempt }) =>
                Match.value(record.phase).pipe(
                  Match.whenOr("gap", "activity", () => windowDetails(ui, props, channel, attempt, record, dock)),
                  Match.orElse(() => lifecycleDetails(ui, props, channel, attempt, record, dock)),
                ),
            },
          ),
      }),
  })

export const ConnectionInspector = Page.component(
  { uses: { store: DevtoolsStore } },
  (props: InspectorProps, { store }, ui) =>
    ui.el(
      "aside",
      { class: "connection-inspector", "aria-label": "Connection details", "data-mode": store.mode },
      details(ui, props, store.mode === "docked"),
      ui.when(store.mode === "popout", () =>
        ui.el("div", { class: "ci-private" }, svgIcon(ui, "lock", 13), "Message bodies and notes are private"),
      ),
    ),
)
