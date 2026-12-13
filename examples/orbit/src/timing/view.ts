import { Boolean as Bool, Match } from "effect"
import { Page } from "@adeptus/core/web"
import { Sensor } from "./model"
import { type Sample, empty, timeRegions } from "./browser"
import { icon } from "../graphics"

const names = { attitude: "Inclinación", thermal: "Temperatura", spectrum: "Frecuencia" }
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
      () => ", antes del fin del HTML",
    ),
    Match.when(
      (n) => at > n,
      () => ", después del fin del HTML",
    ),
    Match.orElse(() => ""),
  )

const summary = (sample: Sample) => {
  const { ssr, http, patch, dom } = readsOf(sample, "spectrum")
  return Match.value(sample.origin).pipe(
    Match.when(
      "missing",
      () => "No se pudo recuperar la medición del servidor. Recarga el documento para repetir la prueba.",
    ),
    Match.when("pending", () => "Midiendo las regiones. El servidor informa de sus lecturas al cerrar el documento."),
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
            "Frecuencia se calculó en SSR. No se observó un parche. El navegador volvió a pedirla a los " +
            ms(http[0].start) +
            relativeToHtml(http[0].start, sample.documentEnd) +
            ".",
        ),
        Match.when(
          { server: true, request: true, patched: true },
          () =>
            "Frecuencia recibió un parche a los " + ms(patch) + " y se pidió por HTTP a los " + ms(http[0].start) + ".",
        ),
        Match.when({ waiting: true }, () => "Esperando a que el DOM reciba Frecuencia…"),
        Match.when(
          { server: true, patched: true },
          () =>
            "Frecuencia llegó en un parche a los " + ms(patch) + ". No se ha observado otra petición del navegador.",
        ),
        Match.when(
          { document: true, server: false, request: true },
          () =>
            "Frecuencia solo se pidió en el navegador, a los " +
            ms(http[0].start) +
            relativeToHtml(http[0].start, sample.documentEnd) +
            ".",
        ),
        Match.when(
          { server: true },
          () => "Frecuencia se resolvió en el servidor. No se ha observado otra petición del navegador.",
        ),
        Match.when(
          { request: true },
          () =>
            "El navegador pidió Frecuencia a los " +
            ms(http[0].start) +
            " y recibió la respuesta a los " +
            ms(http[0].end) +
            ".",
        ),
        Match.orElse(() => "Frecuencia ya está en el DOM. No se ha observado una petición en esta ejecución."),
      ),
    ),
  )
}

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
        "Secuencia de entrega",
        ui.el(
          "small",
          {},
          sample.kind,
          ui.when(sample.documentEnd !== undefined, () => " · Fin del HTML " + ms(sample.documentEnd)),
        ),
      ),
      ui.el(
        "div",
        { class: "time-key" },
        legend("ssr", "Ejecución SSR"),
        legend("http", "Petición HTTP"),
        legend("patch", "Parche"),
        legend("dom", "DOM"),
      ),
    ),
    ui.el(
      "div",
      { class: "time-row time-header" },
      ui.el("span", {}, "Sensor"),
      ui.el("div", { class: "axis" }, ...[0, 1, 2, 3, 4].map((i) => ui.el("span", {}, ms((i * extent) / 4)))),
      ui.el("span", {}, "Lecturas"),
      ui.el("span", {}, "Parche"),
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
    ui.el(
      "details",
      { class: "measurement-help" },
      ui.el("summary", {}, "Cómo se mide"),
      ui.el(
        "p",
        {},
        "Lecturas suma ejecuciones SSR y peticiones HTTP completadas para esta clave, incluidas las revalidaciones mientras la vista siga abierta. El navegador mide desde el inicio del documento o la navegación interna. SSR usa su propio reloj desde que empieza a renderizar. Las barras aproximan la alineación de ambos relojes.",
      ),
      ui.el(
        "p",
        {},
        "Parche indica cuándo se observó el fragmento HTML recibido. DOM indica la primera aparición del dato o error, sin medir el pintado. Una segunda petición puede ocurrir después. Un guion indica que no se vio el evento.",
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
  )
})
