import type { Page } from "effect-router/web"

const paths = {
  monitor: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  signal: "M3 18v2m5-8v8m5-13v13m5-17v17",
  waves: "M1 12h5l3-8 5 16 3-8h6",
  streams: "M3 5h12m-4-4 4 4-4 4M21 12H3m18 7H9m4-4-4 4 4 4",
  db: "M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0m0 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0",
  globe: "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20",
  refresh: "M4 9a8.6 8.6 0 0 1 14-4l2 3m0-5v5h-5M20 15a8.6 8.6 0 0 1-14 4l-2-3m0 5v-5h5",
  play: "M6 3l14 9-14 9z",
  pause: "M6 4h3v16H6zM15 4h3v16h-3z",
  expand: "M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6",
  plus: "M5 12h14m-7-7v14",
  minus: "M5 12h14",
  center: "M5 12a7 7 0 1 1 14 0 7 7 0 1 1-14 0M12 2v4m0 12v4M2 12h4m12 0h4M11 12h2",
  down: "m6 9 6 6 6-6",
  sort: "M6 4v16m-4-4 4 4 4-4M13 5h9m-9 5h7m-7 5h4",
  star: "m12 2 3.1 6.4 7 1-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-1z",
  dish: "m3 5 16 16A11.3 11.3 0 0 1 3 5zm8 8 4-4m0-6a6 6 0 0 1 6 6M5 16l-3 5h8l-1-2",
  clock: "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M12 6v6l4 2",
  bolt: "m14 2-11 12h8l-1 8 11-13h-8z",
  write: "M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4",
  tick: "m4 13 5 5L20 6",
  send: "M21 3 2 10l8 4 4 8zM10 14 21 3",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  warn: "M12 3 1 21h22zM12 10v4m0 3v.1",
  layers: "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
  satellite: "m7 8 4-4 9 9-4 4zM6 1l3 3-5 5-3-3zM20 15l3 3-5 5-3-3zM5 13a6 6 0 0 0 6 6M2 13a9 9 0 0 0 9 9",
  close: "m6 6 12 12M6 18 18 6",
}
export type Icon = keyof typeof paths
export const icon = (ui: Page.TemplateUI, name: Icon, size = 17) =>
  ui.svg(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.7,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      class: "orb-icon",
    },
    ui.svg("path", { d: paths[name] }),
  )

export const utc = (ms: number) => new Date(ms).toISOString().slice(11, 19)
