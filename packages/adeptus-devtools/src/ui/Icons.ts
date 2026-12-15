import type { TemplateElement, TemplateUI } from "@adeptus/core/renderer/template"

export type IconName =
  | "target"
  | "scan"
  | "fold"
  | "unfold"
  | "popout"
  | "dock"
  | "close"
  | "refresh"
  | "back"
  | "forward"
  | "history"
  | "pause"
  | "bolt"
  | "clock"
  | "search"
  | "timeline"
  | "connections"
  | "websocket"
  | "lock"
  | "cache"
  | "lab"
  | "routes"
  | "instances"
  | "agent"
  | "first"
  | "prev"
  | "next"
  | "last"
  | "code"
  | "chevrons"
  | "check"
  | "navigate"
  | "download"
  | "unplug"
  | "layers"

const PATHS: Record<IconName, ReadonlyArray<string>> = {
  scan: [
    "M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3",
    "M12 8v8M8 12h8",
  ],
  fold: ["m8 3 4 4 4-4M5 12h14M8 21l4-4 4 4"],
  unfold: ["m8 7 4-4 4 4M5 12h14M8 17l4 4 4-4"],
  target: ["M12 2v4", "M12 18v4", "M2 12h4", "M18 12h4", "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
  popout: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  dock: ["M4 14h6v6", "M3 21 10 14", "M14 4h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"],
  close: ["M18 6 6 18", "M6 6l12 12"],
  refresh: ["M21 12a9 9 0 1 1-2.64-6.36", "M21 3v6h-6"],
  back: ["M15 18l-6-6 6-6"],
  forward: ["M9 18l6-6-6-6"],
  history: ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5", "M12 7v5l3 2"],
  pause: ["M6 4h4v16H6z", "M14 4h4v16h-4z"],
  bolt: ["M13 2 3 14h7l-1 8 10-12h-7l1-8z"],
  clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.35-4.35"],
  connections: [
    "M12 10a2 2 0 1 1 0 4 2 2 0 1 1 0-4",
    "M8 7a6.5 6.5 0 0 0 0 10M16 7a6.5 6.5 0 0 1 0 10",
    "M5 4a11 11 0 0 0 0 16M19 4a11 11 0 0 1 0 16",
  ],
  websocket: ["M3 7h18l-4-4M21 17H3l4 4"],
  lock: ["M5 10h14v11H5z", "M8 10V7a4 4 0 1 1 8 0v3", "M12 14v3"],
  timeline: ["M3 12h4l3-7 4 14 3-7h4"],
  cache: [
    "M12 3c-4.97 0-9 1.34-9 3v12c0 1.66 4.03 3 9 3s9-1.34 9-3V6c0-1.66-4.03-3-9-3z",
    "M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3",
  ],
  lab: ["M9 3h6", "M10 3v6.5L5.5 18a2 2 0 0 0 1.7 3h9.6a2 2 0 0 0 1.7-3L14 9.5V3"],
  routes: [
    "M6 3v12",
    "M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M18 9a9 9 0 0 1-9 9",
  ],
  instances: ["M3 3h6v6H3zM15 8h6v5h-6zM15 17h6v5h-6zM6 9v10.5h9M6 10.5h9"],
  agent: ["M4 17l6-5-6-5", "M12 19h8"],
  first: ["M6 5v14", "M18 5l-9 7 9 7V5z"],
  prev: ["M15 18l-6-6 6-6"],
  next: ["M9 18l6-6-6-6"],
  last: ["M18 5v14", "M6 5l9 7-9 7V5z"],
  code: ["M16 18l6-6-6-6", "M8 6l-6 6 6 6"],
  chevrons: ["M7 15l5 5 5-5", "M7 9l5-5 5 5"],
  check: ["M20 6 9 17l-5-5"],
  navigate: ["M3 11l19-9-9 19-2-8-8-2z"],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
  unplug: [
    "M19 5l-3 3",
    "M2 22l3-3",
    "M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z",
    "M7.5 13.5 10 11",
    "M10.5 16.5 13 14",
    "M12 6l6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z",
  ],
  layers: ["M12 2 2 7l10 5 10-5-10-5z", "M2 17l10 5 10-5", "M2 12l10 5 10-5"],
}

/** Crisp SVG icon rendered natively via `ui.svg` (`createElementNS` + SSR HTML). */
export const svgIcon = (ui: TemplateUI, name: IconName, size = 14): TemplateElement<never, never> =>
  ui.svg(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.85,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      style: "flex-shrink:0;display:block",
    },
    ...PATHS[name].map((d) => ui.svg("path", { d })),
  )
