import { Page, WebRouter, type ErrorViewProps } from "@adeptus/core/web"
import {
  type ArticleMissing,
  articleRoute,
  directoryRoute,
  docsRoute,
  docsDirectoryRoute,
  DocsRouter,
  indexRoute,
} from "./paths"
import { articlePage, notFound, overview } from "./view"

const missing = Page.screen((_, ui) => notFound(ui.el.bind(ui)))
const failure = Page.screen<ErrorViewProps<ArticleMissing>>(({ error }, ui) => {
  if (error._tag === "LoadFailed" && error.error._tag === "ArticleMissing") return notFound(ui.el.bind(ui))
  return ui.el(
    "main",
    { role: "alert" },
    ui.el("h1", { tabindex: -1, "data-router-focus": true }, "Unable to open this page"),
    ui.el("a", { href: "/" }, "Back to overview"),
  )
})

export const app = WebRouter.define({
  router: DocsRouter,
  pages: {
    overview: { views: { ready: Page.template(indexRoute, (_, ui) => overview(ui.el.bind(ui))) } },
    docs: { views: { ready: Page.template(docsRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) } },
    "docs-directory": {
      views: { ready: Page.template(docsDirectoryRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
    article: {
      views: { ready: Page.template(articleRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
    "article-directory": {
      views: { ready: Page.template(directoryRoute, (page, ui) => articlePage(ui.el.bind(ui), page.data)) },
    },
  },
  screens: {
    notFound: missing,
    error: failure,
    loading: Page.screen((_, ui) => ui.el("p", { role: "status" }, "Loading documentation…")),
  },
})
