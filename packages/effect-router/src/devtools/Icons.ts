/** Crisp 16x16 inline SVG icons matching design/devtools.pen. */
const PATHS = {
  router: `<circle cx="5" cy="5" r="2"/><circle cx="11" cy="11" r="2"/><path d="M7 5h3a2 2 0 0 1 0 4H6a2 2 0 0 0 0 4h3"/>`,
  pause: `<rect x="4" y="3" width="3" height="10" rx="1"/><rect x="9" y="3" width="3" height="10" rx="1"/>`,
  play: `<polygon points="5,3 13,8 5,13" fill="currentColor" stroke="none"/>`,
  lab: `<path d="M6 2h4M7 2v4.2L3.6 12a1.5 1.5 0 0 0 1.3 2.2h6.2a1.5 1.5 0 0 0 1.3-2.2L9 6.2V2"/>`,
  download: `<path d="M8 2v8M5 7l3 3 3-3M3 13h10"/>`,
  more: `<circle cx="3.5" cy="8" r="1.2" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none"/>`,
  close: `<path d="M4 4l8 8M12 4l-8 8"/>`,
  popout: `<path d="M9 3h4v4M13 3L7 9M11 9v4H3V5h4"/>`,
  dock: `<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M9 2.5v11"/>`,
  search: `<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>`,
  refresh: `<path d="M13 8a5 5 0 1 1-1.3-3.4M13 2.5v3h-3"/>`,
  clock: `<circle cx="8" cy="8" r="5.5"/><path d="M8 4.8V8l2.2 1.4"/>`,
  history: `<path d="M3 8a5 5 0 1 0 1.5-3.6L3 6M3 2.5V6h3.5M8 5v3l2 1.2"/>`,
  trash: `<path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5"/>`,
  shield: `<path d="M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4l5-2z"/><path d="M6 8l1.5 1.5L10.5 6.5"/>`,
  branch: `<circle cx="5" cy="4" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="11" cy="6" r="1.5"/><path d="M5 5.5v5M5 9c0-2 6-1 6-3"/>`,
  droplet: `<path d="M8 2.2C8 2.2 3.5 7 3.5 10a4.5 4.5 0 0 0 9 0C12.5 7 8 2.2 8 2.2z"/>`,
  box: `<path d="M8 2l5 2.8v6.4L8 14l-5-2.8V4.8L8 2zM3 4.8L8 7.6l5-2.8M8 7.6V14"/>`,
  layers: `<path d="M8 2.5l5.5 3L8 8.5l-5.5-3L8 2.5zM2.5 8.5L8 11.5l5.5-3M2.5 11.5L8 14.5l5.5-3"/>`,
  back: `<path d="M10 3.5L5.5 8l4.5 4.5"/>`,
  forward: `<path d="M6 3.5L10.5 8 6 12.5"/>`,
  stepFirst: `<path d="M4 3.5v9M11.5 3.5L7 8l4.5 4.5"/>`,
  stepLast: `<path d="M12 3.5v9M4.5 3.5L9 8l-4.5 4.5"/>`,
  chevronDown: `<path d="M4 6l4 4 4-4"/>`,
  chevronRight: `<path d="M6 4l4 4-4 4"/>`,
  terminal: `<path d="M3 4.5l3.5 3.5L3 11.5M8 11.5h5"/>`,
  plugOff: `<path d="M3 3l10 10M6 2.5v2M10 2.5v2M4.5 6.5h7v1a3.5 3.5 0 0 1-7 0v-1zM8 11v2.5"/>`,
  target: `<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"/>`,
  bolt: `<path d="M9 2L4 9h4l-1 5 5-7H8l1-5z"/>`,
  code: `<path d="M5.5 4.5L2.5 8l3 3.5M10.5 4.5L13.5 8l-3 3.5"/>`,
  check: `<path d="M3.5 8.5l3 3 6-6.5"/>`,
  timeline: `<path d="M2 8h2.5l2-4.5 3 9 2-4.5H14"/>`,
  database: `<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>`,
} as const

export type IconName = keyof typeof PATHS

export const icon = (document: Document, name: IconName, size = 14): SVGSVGElement => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("width", String(size))
  svg.setAttribute("height", String(size))
  svg.setAttribute("viewBox", "0 0 16 16")
  svg.setAttribute("fill", "none")
  svg.setAttribute("stroke", "currentColor")
  svg.setAttribute("stroke-width", "1.5")
  svg.setAttribute("stroke-linecap", "round")
  svg.setAttribute("stroke-linejoin", "round")
  svg.setAttribute("aria-hidden", "true")
  svg.innerHTML = PATHS[name]
  return svg
}
