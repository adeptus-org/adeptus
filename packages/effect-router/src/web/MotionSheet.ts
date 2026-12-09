import type { Motion } from "../screen/page/Motion"

/**
 * Where a motion's CSS goes in the browser: one `<style data-effect-router-motion>`
 * per document, written the first time each motion is used. What a motion is stays in
 * `screen/page/Motion`, which pages declare on the server too.
 */

/** What each document's sheet holds already: a document has its own, so a second one
 * (another request's on a server, a test's) is written its motions too. */
const written = new WeakMap<Document, Set<string>>()
const writtenIn = (document: Document): Set<string> => {
  const names = written.get(document) ?? new Set<string>()
  written.set(document, names)
  return names
}

const newSheet = (document: Document): HTMLStyleElement => {
  const sheet = document.createElement("style")
  sheet.dataset.effectRouterMotion = ""
  document.head.append(sheet)
  return sheet
}
const sheetIn = (document: Document): HTMLStyleElement =>
  document.querySelector<HTMLStyleElement>("style[data-effect-router-motion]") ?? newSheet(document)

/** Writes a motion's CSS into a document, once for that document. A motion with no
 * CSS is a type the app animates: there is nothing to write. */
export const install = (document: Document, motion: Motion): void => {
  const names = writtenIn(document)
  if (motion.css === "" || names.has(motion.name)) return
  names.add(motion.name)
  sheetIn(document).append(motion.css + "\n")
}
