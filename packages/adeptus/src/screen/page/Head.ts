import { Array as Arr, Predicate, Schema, type Context, SubscriptionRef } from "effect"
import type { LoadError } from "../../core/errors"
import type { AnyRoute, ErrorOf } from "../../core/route/Route"
import { escapeAttribute, escapeText, inScript } from "../../renderer/Html"
import { safeAttribute } from "../../renderer/Urls"
import type { Follows, Now, Resolved, Uses, UsesOf } from "../../renderer/view/ViewServices"
import { heldNow, resolveUses } from "../../renderer/view/ViewServices"
import type { PageInfo, ReadyProps } from "../../renderer/view/View"

/**
 * Declarative document metadata (`<title>`, `<html>` attributes, `<meta>` and `<link>`
 * tags, JSON-LD structured data) for a route's page. Composed from outermost layout to innermost page on both
 * the server (SSR) and the browser (`Outlet`).
 */

/** An attribute on `<html>`: a string value, `true` for an empty attribute, or `false`/`undefined` to omit.
 *
 * @since 0.1.0
 * @category Pages
 */
export const HeadAttr = /*#__PURE__*/ Schema.Union([Schema.String, Schema.Boolean, Schema.Undefined])
export type HeadAttr = typeof HeadAttr.Type

/** Attributes of a `<meta>` or `<link>` element.
 *
 * @since 0.1.0
 * @category Pages
 */
export const HeadTag = /*#__PURE__*/ Schema.Record(Schema.String, Schema.String)
export type HeadTag = typeof HeadTag.Type

/** One JSON-LD object (`{ "@context": "https://schema.org", "@type": "Product", … }`),
 * written in a `<script type="application/ld+json">`: data, never run. */
export const JsonLd = /*#__PURE__*/ Schema.Record(Schema.String, Schema.Unknown)
export type JsonLd = typeof JsonLd.Type

/** What a route's `head` contributes to the document: its `title`, `htmlAttributes`,
 * `meta` and `links` tags, and `jsonLd` structured data.
 *
 * @since 0.1.0
 * @category Pages
 */
export const DocumentHead = /*#__PURE__*/ Schema.Struct({
  title: /*#__PURE__*/ Schema.optional(Schema.String),
  htmlAttributes: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Record(Schema.String, HeadAttr)),
  meta: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(HeadTag)),
  links: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(HeadTag)),
  /** Structured data for search engines: every layout's and the page's are kept. */
  jsonLd: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(JsonLd)),
})
export type DocumentHead = typeof DocumentHead.Type

/** A `<meta>` or `<link>` as a `head` writes it: an attribute left undefined is not
 * written. A list that mixes shapes (`{ name, content }` beside `{ property, content }`)
 * is inferred with the other shapes' keys as optional `undefined`, so this accepts them.
 *
 * @since 0.2.0
 * @category Pages
 */
export type HeadTagInput = { readonly [name: string]: string | undefined }
/** What a `head` returns: a `DocumentHead` whose tags may leave attributes undefined.
 *
 * @since 0.2.0
 * @category Pages
 */
export type DocumentHeadInput = Omit<DocumentHead, "meta" | "links"> & {
  readonly meta?: ReadonlyArray<HeadTagInput> | undefined
  readonly links?: ReadonlyArray<HeadTagInput> | undefined
}

/** A tag's attributes as the document gets them: only those it defines, and an
 * address that would run script written as an inert one. */
const definedAttributes =
  (element: "meta" | "link") =>
  (tag: HeadTagInput): HeadTag =>
    Object.fromEntries(
      Object.entries(tag)
        .filter((entry): entry is [string, string] => Predicate.isString(entry[1]))
        .map(([name, value]) => [name, safeAttribute(element, name, value)]),
    )

const safeHtmlAttributes = (attributes: Readonly<Record<string, HeadAttr>>): Record<string, HeadAttr> =>
  Object.fromEntries(
    Object.entries(attributes).map(([name, value]) => [
      name,
      Predicate.isString(value) ? safeAttribute("html", name, value) : value,
    ]),
  )

/** The head as the document gets it: each tag with only the attributes it defines, and
 * no address in it that would run script. The server's HTML and the browser's head both
 * write this, so both say the same. */
export const headOf = (input: DocumentHeadInput): DocumentHead => ({
  ...(input.title !== undefined ? { title: input.title } : {}),
  ...(input.htmlAttributes !== undefined ? { htmlAttributes: safeHtmlAttributes(input.htmlAttributes) } : {}),
  ...(input.meta !== undefined ? { meta: input.meta.map(definedAttributes("meta")) } : {}),
  ...(input.links !== undefined ? { links: input.links.map(definedAttributes("link")) } : {}),
  ...(input.jsonLd !== undefined ? { jsonLd: input.jsonLd } : {}),
})

type HeadState<Data, E> =
  | { readonly _tag: "Ready"; readonly data: Data }
  | { readonly _tag: "Failed"; readonly error: LoadError<E> }

/** A route's `head` receives data on success or the load error shown at the destination.
 * Both states have the same decoded params, search, URL, href and under.
 *
 * @since 0.1.0
 * @category Pages
 */
export type HeadPage<R extends AnyRoute> = HeadState<ReadyProps<R>["data"], ErrorOf<R>> &
  Pick<ReadyProps<R>, "params" | "search" | "url" | "under"> & {
    readonly href: string
  }

/** Erased page data passed to `AnyHeadSpec` by the server renderer and browser outlet. */
export type AnyHeadPage = HeadState<unknown, unknown> & {
  readonly params: unknown
  readonly search: unknown
  readonly url: URL
  readonly href: string
  readonly under: PageInfo
}

/** A route's declared head, carrying the services it uses on both client and server.
 *
 * @since 0.1.0
 * @category Pages
 */
export interface HeadSpec<R extends AnyRoute = AnyRoute, out Needs = never> {
  readonly _tag: "HeadSpec"
  /** Phantom type for services required by this head (asked of both client and server). */
  readonly "~needs"?: () => Needs
  /** Phantom route binding so a head for route A cannot be attached to route B. */
  readonly "~route"?: (route: R) => void
  /** The failed level may not have mounted the services its head reads. */
  readonly uses?: Uses
  /** Evaluates the head for the current page and level services. */
  readonly evaluate: (page: AnyHeadPage, services: Context.Context<never>) => DocumentHead
  /** SubscriptionRefs followed by this head, for reactive updates in the browser. */
  readonly refs: (services: Context.Context<never>) => ReadonlyArray<SubscriptionRef.SubscriptionRef<unknown>>
}

/** An erased head spec stored in the views registry. */
export type AnyHeadSpec = HeadSpec<never, unknown>

/**
 * Declares document metadata (`title`, `htmlAttributes`, `meta`, `links`) for a route's
 * page. Composed from outermost layout to innermost page on both server (SSR) and client.
 *
 * ```ts
 * Page.head(product, (page) => {
 *   if (page._tag === "Failed") return { title: "Product unavailable · Supply" }
 *   return {
 *     title: `${page.data.name} · Supply`,
 *     meta: [{ name: "description", content: page.data.summary }],
 *   }
 * })
 * ```
 *
 * With `uses` (and optionally `follows`), reads services of its level and updates the
 * document automatically in the browser whenever a followed `SubscriptionRef` changes:
 *
 * ```ts
 * Page.head(shop, { uses: { theme: Theme }, follows: ({ theme }) => ({ current: theme.current }) },
 *   (_page, _services, { current }) => ({
 *     title: "Supply",
 *     htmlAttributes: { "data-theme": current },
 *   }))
 * ```
 *
 * @since 0.1.0
 * @category Pages
 */
export function head<R extends AnyRoute>(
  route: R,
  compute: (page: HeadPage<R>) => DocumentHeadInput,
): HeadSpec<R, never>
export function head<R extends AnyRoute, const U extends Uses, F extends Follows<F>>(
  route: R,
  spec: { readonly uses: U; readonly follows: (services: Resolved<U>) => F },
  compute: (page: HeadPage<R>, services: Resolved<U>, now: Now<F>) => DocumentHeadInput,
): HeadSpec<R, UsesOf<U>>
export function head<R extends AnyRoute, const U extends Uses>(
  route: R,
  spec: { readonly uses: U },
  compute: (page: HeadPage<R>, services: Resolved<U>) => DocumentHeadInput,
): HeadSpec<R, UsesOf<U>>
export function head<R extends AnyRoute, U extends Uses = Uses, F extends Follows<F> = Follows<Record<string, never>>>(
  _route: R,
  ...args:
    | [compute: (page: HeadPage<R>) => DocumentHeadInput]
    | [
        spec: { readonly uses: U; readonly follows?: (services: Resolved<U>) => F },
        compute: (page: HeadPage<R>, services: Resolved<U>, ...now: ReadonlyArray<Now<F>>) => DocumentHeadInput,
      ]
): HeadSpec<R, UsesOf<U>> {
  // The registry erases the route when storing its spec. Both renderers look
  // up that spec by the same route id as the decoded data, params and search.
  const pageOf = (page: AnyHeadPage) => page as HeadPage<R>
  if (args.length === 1) {
    const [compute] = args
    return Object.freeze({
      _tag: "HeadSpec" as const,
      evaluate: (page: AnyHeadPage) => headOf(compute(pageOf(page))),
      refs: () => Arr.empty(),
    })
  }
  const [spec, compute] = args
  return Object.freeze({
    _tag: "HeadSpec" as const,
    uses: spec.uses,
    evaluate: (page: AnyHeadPage, services: Context.Context<never>) => {
      const resolved = resolveUses(spec.uses, services)
      return headOf(
        spec.follows === undefined
          ? compute(pageOf(page), resolved)
          : compute(pageOf(page), resolved, heldNow(spec.follows(resolved))),
      )
    },
    refs: (services: Context.Context<never>) => {
      if (spec.follows === undefined) return Arr.empty()
      const refs = spec.follows(resolveUses(spec.uses, services))
      return Object.values<unknown>(refs).filter(SubscriptionRef.isSubscriptionRef)
    },
  })
}

// Composition (outermost layout -> innermost page) ---------------------------------

const metaKey = (tag: HeadTag): string => {
  if (typeof tag.name === "string") return `name:${tag.name.toLowerCase()}`
  if (typeof tag.property === "string") return `property:${tag.property.toLowerCase()}`
  if (typeof tag["http-equiv"] === "string") return `http-equiv:${tag["http-equiv"].toLowerCase()}`
  if ("charset" in tag) return "charset"
  return JSON.stringify(Object.entries(tag).sort(([a], [b]) => a.localeCompare(b)))
}

const linkKey = (tag: HeadTag): string => {
  const rel = typeof tag.rel === "string" ? tag.rel.toLowerCase() : ""
  if (rel === "canonical") return "rel:canonical"
  const href = typeof tag.href === "string" ? tag.href : ""
  if (rel !== "" && href !== "") return `rel:${rel}|href:${href}`
  return JSON.stringify(Object.entries(tag).sort(([a], [b]) => a.localeCompare(b)))
}

const dedupeTags = (tags: ReadonlyArray<HeadTag>, keyOf: (tag: HeadTag) => string): ReadonlyArray<HeadTag> => {
  const byKey = new Map<string, HeadTag>()
  for (const tag of tags) byKey.set(keyOf(tag), tag)
  return Array.from(byKey.values())
}

/** Composes heads from outermost layout to innermost page: more specific entries win. */
export const mergeHeads = (heads: ReadonlyArray<DocumentHead>): DocumentHead => {
  let title: string | undefined
  const htmlAttributes: Record<string, HeadAttr> = {}
  const metas: Array<HeadTag> = []
  const links: Array<HeadTag> = []
  const jsonLd: Array<JsonLd> = []

  for (const one of heads) {
    if (one.title !== undefined) title = one.title
    if (one.htmlAttributes !== undefined) {
      for (const [name, value] of Object.entries(one.htmlAttributes)) htmlAttributes[name] = value
    }
    if (one.meta !== undefined) metas.push(...one.meta)
    if (one.links !== undefined) links.push(...one.links)
    if (one.jsonLd !== undefined) jsonLd.push(...one.jsonLd)
  }

  return {
    ...(title !== undefined ? { title } : {}),
    ...(Object.keys(htmlAttributes).length > 0 ? { htmlAttributes } : {}),
    ...(metas.length > 0 ? { meta: dedupeTags(metas, metaKey) } : {}),
    ...(links.length > 0 ? { links: dedupeTags(links, linkKey) } : {}),
    ...(jsonLd.length > 0 ? { jsonLd } : {}),
  }
}

// Safe HTML serialization for SSR --------------------------------------------------

const VALID_ATTR = /^[a-zA-Z_:][a-zA-Z0-9:._-]*$/
export const isSafeAttrName = (name: string): boolean => VALID_ATTR.test(name) && !/^on/i.test(name)

const renderTag = (tagName: "meta" | "link", attrs: HeadTag, render: string): string => {
  const written = Object.entries(attrs)
    .filter(([name]) => isSafeAttrName(name) && name.toLowerCase() !== "data-router-head")
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("")
  return `<${tagName}${written} data-router-head="${escapeAttribute(render)}">`
}

/** The type a JSON-LD script is written with. */
export const jsonLdType = "application/ld+json"

/** A JSON-LD object as the text of its script: JSON that cannot close the element. */
export const jsonLdText = (data: JsonLd): string => inScript(JSON.stringify(data))

/** Renders `<meta>`, `<link>` and JSON-LD `<script>` elements (marked with `data-router-head`) as HTML. */
export const renderHeadTags = (head: DocumentHead, render = ""): string => {
  const parts: Array<string> = []
  for (const meta of head.meta ?? []) parts.push(renderTag("meta", meta, render))
  for (const link of head.links ?? []) parts.push(renderTag("link", link, render))
  for (const data of head.jsonLd ?? []) {
    parts.push(
      `<script type="${jsonLdType}" data-router-head="${escapeAttribute(render)}">${jsonLdText(data)}</script>`,
    )
  }
  return parts.join("")
}

/** Renders `<title>` as escaped HTML when declared. */
export const renderTitle = (title: string): string => `<title>${escapeText(title)}</title>`

/** Applies `htmlAttributes` onto the opening `<html ...>` tag in an HTML template prefix. */
export const applyHtmlAttributes = (before: string, attrs: Readonly<Record<string, HeadAttr>>): string => {
  const entries = Object.entries(attrs).filter(([name]) => isSafeAttrName(name))
  if (entries.length === 0) return before
  return before.replace(/<html\b([^>]*)>/i, (_full, existing: string) => {
    let updated = existing
    for (const [name, value] of entries) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const pattern = new RegExp(`\\s+${escaped}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, "gi")
      updated = updated.replace(pattern, "")
      if (value === true) updated += ` ${name}=""`
      else if (typeof value === "string") updated += ` ${name}="${escapeAttribute(value)}"`
    }
    return `<html${updated}>`
  })
}
