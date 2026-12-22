import { Boolean as Bool, Match } from "effect"
import { Page } from "@adeptus/core/web"
import { Collapsible } from "@adeptus/ui/collapsible"
import { Sensor } from "./model"
import { type Sample, empty, timeRegions } from "./browser"
import { icon } from "../graphics"

const names = { attitude: "Inclination", thermal: "Temperature", spectrum: "Frequency" }
const ms = (t?: number) => (t === undefined ? "—" : t + " ms")
const width = (n: number, extent: number) => ((100 * n) / extent).toFixed(2) + "%"

const readsOf = (sample: Sample, sensor: Sensor) => {
  const ssr = sample.reads.filter((read) => read.sensor === sensor)
  const http = sample.network.filter((read) => read.sensor === sensor)
  const count = ssr.length + http.length
  const dom = sample.dom[sensor]
  const patch = sample.patches[sensor]
  return { sensor, ssr, http, count, dom, patch, repeated: ssr.length > 0 && http.length > 0 && patch === undefined }
}
const relativeToHtml = (at: number, end?: number) =>
  Match.value(end).pipe(
    Match.when(undefined, () => ""),
    Match.when(
      (n) => at < n,
      () => ", before the HTML stream ended",
    ),
    Match.when(
      (n) => at > n,
      () => ", after the HTML stream ended",
    ),
    Match.orElse(() => ""),
  )

const summary = (sample: Sample) => {
  const { ssr, http, patch, dom } = readsOf(sample, "spectrum")
  return Match.value(sample.origin).pipe(
    Match.when("missing", () => "Couldn’t fetch server timing data. Reload the page to repeat the test."),
    Match.when("pending", () => "Measuring regions. The server reports its reads when the HTML stream ends."),
    Match.orElse(() =>
      Match.value({
        server: ssr.length > 0,
        request: http.length > 0,
        patched: patch !== undefined,
        waiting: dom === undefined,
        document: sample.kind === "SSR",
      }).pipe(
        Match.when(
          { server: true, request: true, patched: false },
          () =>
            "SSR computed Frequency. No patch was detected. The browser requested it again at " +
            ms(http[0].start) +
            relativeToHtml(http[0].start, sample.documentEnd) +
            ".",
        ),
        Match.when(
          { server: true, request: true, patched: true },
          () =>
            "Frequency received a patch at " +
            ms(patch) +
            " and the browser requested it over HTTP at " +
            ms(http[0].start) +
            ".",
        ),
        Match.when({ waiting: true }, () => "Waiting for Frequency to appear in the DOM…"),
        Match.when(
          { server: true, patched: true },
          () => "Frequency arrived in a patch at " + ms(patch) + ". No further browser request was detected.",
        ),
        Match.when(
          { document: true, server: false, request: true },
          () =>
            "Only the browser requested Frequency, at " +
            ms(http[0].start) +
            relativeToHtml(http[0].start, sample.documentEnd) +
            ".",
        ),
        Match.when({ server: true }, () => "The server resolved Frequency. No further browser request was detected."),
        Match.when(
          { request: true },
          () =>
            "The browser requested Frequency at " +
            ms(http[0].start) +
            " and received the response at " +
            ms(http[0].end) +
            ".",
        ),
        Match.orElse(() => "Frequency is already in the DOM. No request was detected during this run."),
      ),
    ),
  )
}

const TimingHelp = Page.component(
  { name: "TimingHelp", state: () => ({ open: false, help: Collapsible.local({ id: "timing-help" }) }) },
  ({ rows }: { rows: ReadonlyArray<ReturnType<typeof readsOf>> }, _, ui) => {
    const { open, help } = ui.state.value
    return help.render({ open, onOpenChange: (next) => ui.state.update((state) => ({ ...state, open: next })) }, () =>
      Collapsible.Root(
        ui,
        help,
        { attrs: { class: "measurement-help" } },
        Collapsible.Trigger(ui, help, {}, "How timing works"),
        Collapsible.Panel(
          ui,
          help,
          {},
          ui.el(
            "p",
            {},
            "The Reads column counts completed SSR runs and HTTP requests for this key, including revalidations while the view stays open. Browser timing starts with the document or an in-app navigation. The server uses a separate clock that starts when rendering begins. The bars align the two clocks approximately.",
          ),
          ui.el(
            "p",
            {},
            "Patch marks when the HTML fragment was detected. DOM marks when the result or error first appeared in the document. It doesn’t measure paint. A second request may follow. A dash means the event wasn’t observed.",
          ),
          ...rows.map((r) =>
            ui.el(
              "p",
              {},
              r.sensor,
              " · SSR ",
              r.ssr.map((x) => ms(x.start) + " → " + ms(x.end)).join(", ") || "—",
              " · HTTP ",
              r.http.map((x) => ms(x.start) + " → " + ms(x.end)).join(", ") || "—",
            ),
          ),
        ),
      ),
    )
  },
)

export const Waterfall = Page.component({ name: "StreamTiming", state: empty }, ({ run }: { run: string }, _, ui) => {
  const sample = ui.state.value
  const rows = Sensor.literals.map((sensor) => readsOf(sample, sensor))
  const end = Math.max(
    1,
    ...rows.flatMap((r) => [r.dom ?? 0, r.patch ?? 0, ...r.ssr.map((s) => s.end), ...r.http.map((s) => s.end)]),
  )
  const extent = Math.max(500, Math.ceil(end / 500) * 500)
  const marker = (kind: string, t?: number) =>
    ui.when(t !== undefined, () =>
      ui.el("i", { class: "mark " + kind, style: "left:" + width(t ?? 0, extent), title: kind + " · " + ms(t) }),
    )
  const bar = (kind: string, span: { start: number; end: number }) =>
    ui.el("i", {
      class: "duration " + kind,
      style: "left:" + width(span.start, extent) + ";width:" + width(span.end - span.start, extent),
      title: kind + " · " + ms(span.start) + " → " + ms(span.end),
    })
  const legend = (type: string, label: string) => ui.el("span", {}, ui.el("i", { class: type }), label)
  const repeated = rows.some((r) => r.repeated)
  return ui.el(
    "section",
    { class: "card waterfall", "data-kind": sample.kind, ref: timeRegions({ run, show: ui.state.set }) },
    ui.el(
      "div",
      { class: "card-header" },
      ui.el(
        "h2",
        {},
        icon(ui, "streams"),
        "Delivery timeline",
        ui.el(
          "small",
          {},
          sample.kind,
          ui.when(sample.documentEnd !== undefined, () => " · End of HTML " + ms(sample.documentEnd)),
        ),
      ),
      ui.el(
        "div",
        { class: "time-key" },
        legend("ssr", "SSR run"),
        legend("http", "HTTP request"),
        legend("patch", "Patch"),
        legend("dom", "DOM"),
      ),
    ),
    ui.el(
      "div",
      { class: "time-row time-header" },
      ui.el("span", {}, "Sensor"),
      ui.el("div", { class: "axis" }, ...[0, 1, 2, 3, 4].map((i) => ui.el("span", {}, ms((i * extent) / 4)))),
      ui.el("span", {}, "Reads"),
      ui.el("span", {}, "Patch"),
      ui.el("span", {}, "DOM"),
    ),
    ...rows.map(({ sensor, ssr, http, dom, patch, count, repeated: extra }) =>
      ui.el(
        "div",
        {
          class: "time-row data-row",
          "data-timing": sensor,
          "data-read-count": String(count),
          "data-arrival": dom?.toString(),
          "data-patch": patch?.toString(),
        },
        ui.el("strong", {}, names[sensor]),
        ui.el(
          "div",
          { class: "axis plot" },
          ...ssr.map((span) => bar("ssr", span)),
          ...http.map((span) => bar("http", span)),
          marker("patch", patch),
          marker("dom", dom),
        ),
        ui.el(
          "span",
          { class: extra ? "extra" : "" },
          Bool.match(sample.origin === "done", { onTrue: () => String(count), onFalse: () => "—" }),
        ),
        ui.el("span", {}, ms(patch)),
        ui.el("span", {}, ms(dom)),
      ),
    ),
    ui.el(
      "div",
      { class: "diagnosis", "data-repeat": String(repeated) },
      icon(ui, repeated ? "warn" : "clock", 16),
      ui.el("p", {}, summary(sample)),
    ),
    TimingHelp(ui, { rows }),
  )
})
