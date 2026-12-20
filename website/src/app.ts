import { Page, WebRouter, type ErrorViewProps } from "@adeptus/core/web"
import {
  type ApiModuleMissing,
  apiIndexDirectoryRoute,
  apiIndexRoute,
  apiModuleDirectoryRoute,
  apiModuleRoute,
  type ArticleMissing,
  articleRoute,
  directoryRoute,
  docsRoute,
  docsDirectoryRoute,
  DocsRouter,
  indexRoute,
} from "./paths"
import { apiIndexPage, apiModulePage } from "./api-view"
import { apiHead, articleHead, moduleHead, pageHead } from "./head"
import { articlePage, notFound, overview } from "./view"

const missing = Page.screen((_, ui) => notFound(ui.el.bind(ui)))
const failure = Page.screen<ErrorViewProps<ArticleMissing | ApiModuleMissing>>(({ error }, ui) => {
  if (error._tag === "LoadFailed") return notFound(ui.el.bind(ui))
  return ui.el(
    "main",
    { role: "alert" },
    ui.el("h1", { tabindex: -1, "data-router-focus": true }, "Unable to open this page"),
    ui.el("a", { href: "/" }, "Back to overview"),
  )
})

const apiModule = <R extends typeof apiModuleRoute | typeof apiModuleDirectoryRoute>(route: R) =>
  Page.template(route, (page, ui) => apiModulePage(ui.el.bind(ui), page.data))
const apiIndex = <R extends typeof apiIndexRoute | typeof apiIndexDirectoryRoute>(route: R) =>
  Page.template(route, (page, ui) => apiIndexPage(ui.el.bind(ui), page.data))

export const app = WebRouter.define({
  router: DocsRouter,
  pages: {
    overview: {
      head: Page.head(indexRoute, (page) =>
        page._tag === "Ready" ? pageHead("/", page.data.title, page.data.description) : {},
      ),
      views: { ready: Page.template(indexRoute, (_, ui) => overview(ui.el.bind(ui))) },
    },
    docs: {
      head: Page.head(docsRoute, articleHead),
      views: { ready: Page.template(docsRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
    "docs-directory": {
      head: Page.head(docsDirectoryRoute, articleHead),
      views: { ready: Page.template(docsDirectoryRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
    article: {
      head: Page.head(articleRoute, articleHead),
      views: { ready: Page.template(articleRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
    "article-directory": {
      head: Page.head(directoryRoute, articleHead),
      views: { ready: Page.template(directoryRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
    api: { head: Page.head(apiIndexRoute, apiHead), views: { ready: apiIndex(apiIndexRoute) } },
    "api-directory": {
      head: Page.head(apiIndexDirectoryRoute, apiHead),
      views: { ready: apiIndex(apiIndexDirectoryRoute) },
    },
    "api-module": { head: Page.head(apiModuleRoute, moduleHead), views: { ready: apiModule(apiModuleRoute) } },
    "api-module-directory": {
      head: Page.head(apiModuleDirectoryRoute, moduleHead),
      views: { ready: apiModule(apiModuleDirectoryRoute) },
    },
  },
  screens: {
    notFound: missing,
    error: failure,
    loading: Page.screen((_, ui) => ui.el("p", { role: "status" }, "Loading documentation…")),
  },
})
