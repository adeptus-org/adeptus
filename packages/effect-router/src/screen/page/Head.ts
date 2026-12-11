import { Array as Arr, Context, Option, Record, Schema, SubscriptionRef } from "effect"
import type { AnyRoute } from "../../core/route/Route"
import { escapeAttribute, escapeText } from "../../renderer/Html"
import type { Follows, Now, Resolved, Uses, UsesOf } from "../../renderer/template/Template"
import { ServiceNotProvided } from "../../renderer/template/Template"
import type { PageInfo, ReadyProps } from "../../renderer/view/View"

/**
 * Declarative document metadata (`<title>`, `<html>` attributes, `<meta>` and `<link>`
 * tags) for a route's page. Composed from outermost layout to innermost page on both
 * the server (SSR) and the browser (`Outlet`).
 */

/** An attribute on `<html>`: a string value, `true` for an empty attribute, or `false`/`undefined` to omit. */
export const HeadAttr = Schema.Union([Schema.String, Schema.Boolean, Schema.Undefined])
export type HeadAttr = typeof HeadAttr.Type

/** Attributes of a `<meta>` or `<link>` element. */
export const HeadTag = Schema.Record(Schema.String, Schema.String)
export type HeadTag = typeof HeadTag.Type

/** What a route's `head` contributes to the document. */
export const DocumentHead = Schema.Struct({
  title: Schema.optional(Schema.String),
  htmlAttributes: Schema.optional(Schema.Record(Schema.String, HeadAttr)),
  meta: Schema.optional(Schema.Array(HeadTag)),
  links: Schema.optional(Schema.Array(HeadTag)),
})
export type DocumentHead = typeof DocumentHead.Type

/** What a route's `head` function is handed: its decoded data, params, search, URL, href and under. */
export type HeadPage<R extends AnyRoute> = Pick<ReadyProps<R>, "data" | "params" | "search" | "url" | "under"> & {
  readonly href: string
}

/** Erased page data passed to `AnyHeadSpec` by the server renderer and browser outlet. */
export interface AnyHeadPage {
  readonly data: unknown
  readonly params: unknown
  readonly search: unknown
  readonly url: URL
  readonly href: string
  readonly under: PageInfo
}

/** A route's declared head, carrying the services it uses on both client and server. */
export interface HeadSpec<R extends AnyRoute = AnyRoute, out Needs = never> {
  readonly _tag: "HeadSpec"
  /** Phantom type for services required by this head (asked of both client and server). */
  readonly "~needs"?: () => Needs
  /** Phantom route binding so a head for route A cannot be attached to route B. */
  readonly "~route"?: (route: R) => void
  /** Evaluates the head for the current page and level services. */
  readonly evaluate: (page: AnyHeadPage, services: Context.Context<never>) => DocumentHead
  /** SubscriptionRefs followed by this head, for reactive updates in the browser. */
  readonly refs: (services: Context.Context<never>) => ReadonlyArray<SubscriptionRef.SubscriptionRef<unknown>>
}

/** An erased head spec stored in the views registry. */
export type AnyHeadSpec = HeadSpec<never, unknown>

const resolveUses = <U extends Uses>(uses: U, services: Context.Context<never>): Resolved<U> =>
  Record.map(uses, (key) =>
    Option.getOrThrowWith(Context.getOption(services, key), () => new ServiceNotProvided({ service: key.key })),
  ) as Resolved<U>

const heldNow = <F extends Follows<F>>(refs: F): Now<F> => {
  const now: { [K in keyof F]?: unknown } = {}
  for (const name of Object.keys(refs).filter((key): key is Extract<keyof F, string> => key in refs)) {
    now[name] = SubscriptionRef.getUnsafe<unknown>(refs[name] as SubscriptionRef.SubscriptionRef<unknown>)
  }
  return now as Now<F>
}

/**
 * Declares document metadata (`title`, `htmlAttributes`, `meta`, `links`) for a route's
 * page. Composed from outermost layout to innermost page on both server (SSR) and client.
 *
 * ```ts
 * Page.head(product, (page) => ({
 *   title: `${page.data.name} — Supply`,
 *   meta: [{ name: "description", content: page.data.summary }],
 * }))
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
 */
export function head<R extends AnyRoute>(
  route: R,
  compute: (page: HeadPage<R>) => DocumentHead,
): HeadSpec<R, never>
export function head<R extends AnyRoute, const U extends Uses, F extends Follows<F>>(
  route: R,
  spec: { readonly uses: U; readonly follows: (services: Resolved<U>) => F },
  compute: (page: HeadPage<R>, services: Resolved<U>, now: Now<F>) => DocumentHead,
): HeadSpec<R, UsesOf<U>>
export function head<R extends AnyRoute, const U extends Uses>(
  route: R,
  spec: { readonly uses: U },
  compute: (page: HeadPage<R>, services: Resolved<U>) => DocumentHead,
): HeadSpec<R, UsesOf<U>>
export function head<R extends AnyRoute, U extends Uses = Uses, F extends Follows<F> = Follows<Record<string, never>>>(
  _route: R,
  specOrCompute:
    | ((page: HeadPage<R>) => DocumentHead)
    | { readonly uses: U; readonly follows?: (services: Resolved<U>) => F },
  maybeCompute?:
    | ((page: HeadPage<R>, services: Resolved<U>) => DocumentHead)
    | ((page: HeadPage<R>, services: Resolved<U>, now: Now<F>) => DocumentHead),
): HeadSpec<R, UsesOf<U>> {
  if (typeof specOrCompute === "function") {
    return Object.freeze({
      _tag: "HeadSpec" as const,
      evaluate: (page: AnyHeadPage) => specOrCompute(page as HeadPage<R>),
      refs: () => Arr.empty(),
    })
  }
  const spec = specOrCompute
  const compute = maybeCompute!
  return Object.freeze({
    _tag: "HeadSpec" as const,
    evaluate: (page: AnyHeadPage, services: Context.Context<never>) => {
      const resolved = resolveUses(spec.uses, services)
      if (spec.follows === undefined) {
        return (compute as (page: HeadPage<R>, services: Resolved<U>) => DocumentHead)(page as HeadPage<R>, resolved)
      }
      const followed = spec.follows(resolved)
      return (compute as (page: HeadPage<R>, services: Resolved<U>, now: Now<F>) => DocumentHead)(
        page as HeadPage<R>,
        resolved,
        heldNow(followed),
      )
    },
    refs: (services: Context.Context<never>) => {
      if (spec.follows === undefined) return Arr.empty()
      const resolved = resolveUses(spec.uses, services)
      return Object.values(spec.follows(resolved)) as ReadonlyArray<SubscriptionRef.SubscriptionRef<unknown>>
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

  for (const one of heads) {
    if (one.title !== undefined) title = one.title
    if (one.htmlAttributes !== undefined) {
      for (const [name, value] of Object.entries(one.htmlAttributes)) htmlAttributes[name] = value
    }
    if (one.meta !== undefined) metas.push(...one.meta)
    if (one.links !== undefined) links.push(...one.links)
  }

  return {
    ...(title !== undefined ? { title } : {}),
    ...(Object.keys(htmlAttributes).length > 0 ? { htmlAttributes } : {}),
    ...(metas.length > 0 ? { meta: dedupeTags(metas, metaKey) } : {}),
    ...(links.length > 0 ? { links: dedupeTags(links, linkKey) } : {}),
  }
}

// Safe HTML serialization for SSR --------------------------------------------------

const VALID_ATTR = /^[a-zA-Z_:][a-zA-Z0-9:._-]*$/
const isSafeAttrName = (name: string): boolean => VALID_ATTR.test(name) && !/^on/i.test(name)

const renderTag = (tagName: "meta" | "link", attrs: HeadTag): string => {
  const written = Object.entries(attrs)
    .filter(([name]) => isSafeAttrName(name))
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("")
  return `<${tagName}${written} data-router-head="">`
}

/** Renders `<meta>` and `<link>` elements (marked with `data-router-head`) as HTML. */
export const renderHeadTags = (head: DocumentHead): string => {
  const parts: Array<string> = []
  for (const meta of head.meta ?? []) parts.push(renderTag("meta", meta))
  for (const link of head.links ?? []) parts.push(renderTag("link", link))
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
