/**
 * Addresses a template writes into attributes the browser follows (`href`, `src`,
 * `action`, …): an address that would run script instead (`javascript:`,
 * `vbscript:`, a `data:` document) is written as an inert one. The server's HTML and
 * the browser's elements both read the description, so both say the same.
 */

/** Attributes whose value the browser loads, follows or submits to. */
const followed: ReadonlySet<string> = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "xlink:href",
  "data",
  "poster",
  "cite",
  "background",
  "codebase",
  "manifest",
])

/** What an address that would run script is written as. */
export const inertUrl = "about:blank#blocked"

/** `data:` media an element shows and never runs. */
const shownData =
  /^data:(?:image\/(?:png|gif|jpe?g|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|video\/[\w.+-]+|audio\/[\w.+-]+)[;,]/i
/** An SVG image runs no script inside an `<img>`; inside an `<object>` or a frame it does. */
const svgData = /^data:image\/svg\+xml[;,]/i

/** The address as the URL parser reads it: tabs and newlines dropped anywhere, controls
 * and spaces dropped in front. */
const parsed = (value: string): string => {
  const kept = value.replace(/[\t\n\r]/g, "")
  let start = 0
  while (start < kept.length && kept.charCodeAt(start) <= 0x20) start++
  return kept.slice(start)
}

const runsScript = (tag: string, value: string): boolean => {
  const address = parsed(value)
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(address)?.[1]?.toLowerCase()
  if (scheme === "javascript" || scheme === "vbscript") return true
  if (scheme !== "data") return false
  return !shownData.test(address) && !(tag === "img" && svgData.test(address))
}

/** An attribute's value as it may be written on `tag`: the same, unless it is an
 * address the browser would run as script. */
export const safeAttribute = (tag: string, name: string, value: string): string =>
  followed.has(name.toLowerCase()) && runsScript(tag.toLowerCase(), value) ? inertUrl : value
