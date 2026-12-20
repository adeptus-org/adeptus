import { moduleTitle, type ApiModule } from "./api-model"
import type { ArticleSummary } from "./article-model"
import { headline } from "./hero"
import { apiHref, articleHref } from "./paths"

// The same origin as the sitemap, including when rendering at prerender.local.
declare const __DOCS_ORIGIN__: string
declare const __SOCIAL_IMAGE__: string
const image = new URL(__SOCIAL_IMAGE__, __DOCS_ORIGIN__).href
const imageAlt = `Adeptus · ${headline}`

export function pageHead(path: string, title: string, description: string) {
  const href = new URL(path, __DOCS_ORIGIN__).href
  return {
    title,
    links: [{ rel: "canonical", href }],
    meta: [
      { name: "description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Adeptus" },
      { property: "og:url", content: href },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:image", content: image },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: imageAlt },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: image },
      { name: "twitter:image:alt", content: imageAlt },
    ],
  }
}

type HeadState<A> = { readonly _tag: "Ready"; readonly data: A } | { readonly _tag: "Failed" }

export const articleHead = (page: HeadState<ArticleSummary>) => {
  if (page._tag === "Failed") return {}
  const { data } = page
  return pageHead(articleHref(data.slug), `${data.title} · Adeptus`, data.summary)
}

export const apiHead = () =>
  pageHead(
    apiHref(),
    "API reference · Adeptus",
    "Public TypeScript APIs for @adeptus/core, @adeptus/ui and @adeptus/devtools, grouped by package and entry point.",
  )

export const moduleHead = (page: HeadState<ApiModule>) => {
  if (page._tag === "Failed") return {}
  const { data } = page
  return pageHead(
    apiHref(data.pkg, data.module),
    `${moduleTitle(data)} · API · Adeptus`,
    data.summary || `Exports, TypeScript declarations and documentation for ${moduleTitle(data)}.`,
  )
}
