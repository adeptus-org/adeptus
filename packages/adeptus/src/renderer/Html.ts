/**
 * What any HTML the router writes needs, said once: text and attribute values escaped,
 * and JSON that can sit in a `<script>`. The template writer, the server's late
 * patches and the payload all use these, so none of them escapes in a way of its own.
 */

/** Elements that cannot contain text, children or a composed view. */
const voidNames = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"] as const
export type VoidTag = typeof voidNames[number]
export const voidTags: ReadonlySet<string> = new Set(voidNames)

/** Text between tags: `&`, `<` and `>` escaped. */
export const escapeText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** An attribute's value, inside double quotes: the text's escapes and `"`. */
export const escapeAttribute = (text: string): string => escapeText(text).replaceAll('"', "&quot;")

/** JSON as it can sit in a `<script>`: what `HtmlServer.serializeState` of effect/ui does. */
export const inScript = (json: string): string =>
  json.replace(/[<\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)
