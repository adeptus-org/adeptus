import { Effect, Schema } from "effect"
import { Query, Route, Router } from "effect-router"
import { Article } from "./article-model"
import { articles } from "./articles"

export const overviewHead = {
  title: "Effect Router documentation",
  description:
    "Build a type-safe web application with Effect Router. Learn routing, data loading, actions, and server rendering.",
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
  load: () => Route.query(Overview, {}),
})

const articleAt = <const Id extends string>(id: Id) =>
  Route.define({
    id,
    params: Schema.Struct({ slug: Schema.String }),
    load: ({ params }) => Route.query(ArticleBySlug, params),
    onLoadError: "destination",
  })

export const articleRoute = articleAt("article")
// Directory-based static hosts may add a trailing slash to the incoming URL.
export const directoryRoute = articleAt("article-directory")

export class DocsRouter extends Router.Service<DocsRouter>()(
  "docs/Router",
  Route.tree([
    { path: "/", route: indexRoute },
    { path: "/docs/:slug", route: articleRoute },
    { path: "/docs/:slug/", route: directoryRoute },
  ]),
) {}

export const articleHref = (slug: string) => DocsRouter.tree.href(articleRoute, { slug })

const missingHead = {
  title: "Page not found · Effect Router",
  description: "Find a guide in the Effect Router documentation.",
}

export const headFor = Effect.fnUntraced(function* (url: URL) {
  const match = yield* DocsRouter.tree.match(url)
  if (match._tag !== "Matched") return missingHead
  if (match.routeId === "overview") return overviewHead
  const article = articlesBySlug.get(match.params.slug)
  return article ? { title: `${article.title} · Effect Router`, description: article.summary } : missingHead
})
