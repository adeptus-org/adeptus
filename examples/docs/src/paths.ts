import { Effect, Schema } from "effect"
import { Query, Route, Router } from "@adeptus/core"
import { Article } from "./article-model"
import { articles } from "./articles"

export const overviewHead = {
  title: "Adeptus · Full-stack TypeScript with Effect",
  description:
    "Build a full-stack TypeScript app with Effect. Start with a working app, explore typed routes and queries, then add server rendering.",
}

const Overview = Query.define("docs/Overview", {
  success: Schema.Struct({ title: Schema.String, description: Schema.String }),
  fetch: () => Effect.succeed(overviewHead),
})

export class ArticleMissing extends Schema.TaggedError<ArticleMissing>()("ArticleMissing", { slug: Schema.String }) {}

const articlesBySlug = new Map(articles.map((article) => [article.slug, article]))
const ArticleBySlug = Query.define("docs/ArticleBySlug", {
  args: { slug: Schema.String },
  success: Article,
  error: ArticleMissing,
  fetch: ({ slug }) =>
    Effect.fromNullishOr(articlesBySlug.get(slug)).pipe(Effect.mapError(() => new ArticleMissing({ slug }))),
})

export const indexRoute = Route.define({
  id: "overview",
  query: () => Route.query(Overview, {}),
})

const articleAt = <const Id extends string>(id: Id) =>
  Route.define({
    id,
    params: Schema.Struct({ slug: Schema.String }),
    query: ({ params }) => Route.query(ArticleBySlug, params),
    onLoadError: "destination",
  })

const introductionAt = <const Id extends string>(id: Id) =>
  Route.define({ id, query: () => Route.query(ArticleBySlug, { slug: "introduction" }) })

export const docsRoute = introductionAt("docs")
export const docsDirectoryRoute = introductionAt("docs-directory")
export const articleRoute = articleAt("article")
// Directory-based static hosts may add a trailing slash to the incoming URL.
export const directoryRoute = articleAt("article-directory")

export class DocsRouter extends Router.Service<DocsRouter>()(
  "docs/Router",
  Route.tree([
    { path: "/", route: indexRoute },
    { path: "/docs", route: docsRoute },
    { path: "/docs/", route: docsDirectoryRoute },
    { path: "/docs/:slug", route: articleRoute },
    { path: "/docs/:slug/", route: directoryRoute },
  ]),
) {}

export const articleHref = (slug: string) =>
  slug === "introduction" ? DocsRouter.tree.href(docsRoute) : DocsRouter.tree.href(articleRoute, { slug })

const missingHead = {
  title: "Page not found · Adeptus",
  description: "Find a guide in the Adeptus documentation.",
}

export const headFor = Effect.fnUntraced(function* (url: URL) {
  const match = yield* DocsRouter.tree.match(url)
  if (match._tag !== "Matched") return missingHead
  if (match.routeId === "overview") return overviewHead
  const article = articlesBySlug.get("slug" in match.params ? match.params.slug : "introduction")
  return article ? { title: `${article.title} · Adeptus`, description: article.summary } : missingHead
})
