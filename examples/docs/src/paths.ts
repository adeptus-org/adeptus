import { Effect, Schema } from "effect"
import { Query, Route, Router } from "@adeptus/core"
import { Article, ArticleSummary, SearchIndex } from "./article-model"
import { ApiIndex, ApiModule, moduleTitle } from "./api-model"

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

// The guides, written by guide-data.ts: their index in the main bundle, each guide's
// sections in a chunk of their own, loaded when its page is opened, and the text search
// reads in another, loaded when the reader opens search.
const generatedGuides = import.meta.glob<unknown>("./generated/guides/index.json", { eager: true, import: "default" })
const generatedPages = import.meta.glob<unknown>("./generated/guides/page/*.json", { import: "default" })
const generatedSearch = import.meta.glob<unknown>("./generated/guides/search.json", { import: "default" })

/** Every guide, in reading order: the menu, search and the pager share it. The index is
 * build output, so one that does not decode is a broken build and stops it. */
export const articleIndex = Schema.decodeUnknownSync(Schema.Array(ArticleSummary))(Object.values(generatedGuides)[0])

const articlesBySlug = new Map(articleIndex.map((article) => [article.slug, article]))

/** The sections of every guide, for search. Like the index, they are build output. */
export const searchIndex: Effect.Effect<SearchIndex> = Effect.fromNullishOr(Object.values(generatedSearch)[0]).pipe(
  Effect.flatMap((load) => Effect.promise(load)),
  Effect.flatMap(Schema.decodeUnknownEffect(SearchIndex)),
  Effect.orDie,
)

const ArticleBySlug = Query.define("docs/ArticleBySlug", {
  args: { slug: Schema.String },
  success: Article,
  error: ArticleMissing,
  fetch: ({ slug }) =>
    Effect.fromNullishOr(generatedPages[`./generated/guides/page/${slug}.json`]).pipe(
      Effect.mapError(() => new ArticleMissing({ slug })),
      Effect.flatMap((load) => Effect.promise(load)),
      Effect.flatMap(Schema.decodeUnknownEffect(Article)),
      Effect.catchTag("SchemaError", Effect.die),
    ),
})

// The API reference, written by api-reference.mjs: a small index in the main bundle,
// and each module's JSON in a chunk of its own, loaded when its page is opened.
const generatedIndex = import.meta.glob<unknown>("./generated/api/index.json", { eager: true, import: "default" })
const generatedModules = import.meta.glob<unknown>("./generated/api/*/*.json", { import: "default" })

/** Every module of the reference, from the generated index (none before it is generated). */
export const apiIndex: Effect.Effect<ApiIndex, Schema.SchemaError> = Schema.decodeUnknownEffect(ApiIndex)(
  Object.values(generatedIndex)[0] ?? [],
)

export class ApiModuleMissing extends Schema.TaggedError<ApiModuleMissing>()("ApiModuleMissing", {
  pkg: Schema.String,
  module: Schema.String,
}) {}

const ApiReference = Query.define("docs/ApiReference", {
  success: ApiIndex,
  fetch: () => Effect.orDie(apiIndex),
})

const ApiModuleById = Query.define("docs/ApiModuleById", {
  args: { pkg: Schema.String, module: Schema.String },
  success: ApiModule,
  error: ApiModuleMissing,
  fetch: ({ pkg, module }) =>
    Effect.fromNullishOr(
      module === "index" && pkg === "" ? undefined : generatedModules[`./generated/api/${pkg}/${module}.json`],
    ).pipe(
      Effect.mapError(() => new ApiModuleMissing({ pkg, module })),
      Effect.flatMap((load) => Effect.promise(load)),
      Effect.flatMap(Schema.decodeUnknownEffect(ApiModule)),
      Effect.catchTag("SchemaError", Effect.die),
    ),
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

const apiIndexAt = <const Id extends string>(id: Id) => Route.define({ id, query: () => Route.query(ApiReference, {}) })

const apiModuleAt = <const Id extends string>(id: Id) =>
  Route.define({
    id,
    params: Schema.Struct({ pkg: Schema.String, module: Schema.String }),
    query: ({ params }) => Route.query(ApiModuleById, params),
    onLoadError: "destination",
  })

export const apiIndexRoute = apiIndexAt("api")
export const apiIndexDirectoryRoute = apiIndexAt("api-directory")
export const apiModuleRoute = apiModuleAt("api-module")
export const apiModuleDirectoryRoute = apiModuleAt("api-module-directory")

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
    { path: "/api", route: apiIndexRoute },
    { path: "/api/", route: apiIndexDirectoryRoute },
    { path: "/api/:pkg/:module", route: apiModuleRoute },
    { path: "/api/:pkg/:module/", route: apiModuleDirectoryRoute },
  ]),
) {}

export const articleHref = (slug: string) =>
  slug === "introduction" ? DocsRouter.tree.href(docsRoute) : DocsRouter.tree.href(articleRoute, { slug })

export const apiHref = (pkg?: string, module?: string) =>
  pkg && module ? DocsRouter.tree.href(apiModuleRoute, { pkg, module }) : DocsRouter.tree.href(apiIndexRoute)

const apiHead = {
  title: "API reference · Adeptus",
  description:
    "Every export of @adeptus/core, @adeptus/ui and @adeptus/devtools, with its declaration and documentation.",
}

const missingHead = {
  title: "Page not found · Adeptus",
  description: "Find a guide in the Adeptus documentation.",
}

export const headFor = Effect.fnUntraced(function* (url: URL) {
  const match = yield* DocsRouter.tree.match(url)
  if (match._tag !== "Matched") return missingHead
  if (match.routeId === "overview") return overviewHead
  if (match.routeId === "api" || match.routeId === "api-directory") return apiHead
  if ("pkg" in match.params) {
    const { pkg, module } = match.params
    const found = (yield* Effect.orDie(apiIndex)).find((entry) => entry.pkg === pkg && entry.module === module)
    return found
      ? { title: `${moduleTitle(found)} · API · Adeptus`, description: found.summary || apiHead.description }
      : missingHead
  }
  const article = articlesBySlug.get("slug" in match.params ? match.params.slug : "introduction")
  return article ? { title: `${article.title} · Adeptus`, description: article.summary } : missingHead
})
