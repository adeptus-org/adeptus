import { Layer } from "effect"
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
import { HistoryDemo } from "./navigation-demo"
import { Outline } from "./outline"
import { documentAttributes, documentHead, Preferences } from "./preferences"
import { Search } from "./search"
import { articlePage, notFound, overview } from "./view"

/** What the pages share across navigations: the reader's preferences, search, the
 * outline of the page on screen and the history demo. The server and the browser
 * each build them once. */
export const services = Layer.mergeAll(Preferences.layer, Search.layer, Outline.layer, HistoryDemo.layer)

const missing = Page.screen()((_, ui) => notFound(ui))
const failure = Page.screen<ErrorViewProps<ArticleMissing | ApiModuleMissing>>()(({ error }, ui) =>
  error._tag === "LoadFailed"
    ? notFound(ui)
    : ui.el(
        "main",
        { role: "alert" },
        ui.el("h1", { tabindex: -1, "data-router-focus": true }, "Unable to open this page"),
        ui.el("a", { href: "/" }, "Back to overview"),
      ),
)

const apiModule = <R extends typeof apiModuleRoute | typeof apiModuleDirectoryRoute>(route: R) =>
  Page.template(route, (page, ui) => apiModulePage(ui, page.data))
const apiIndex = <R extends typeof apiIndexRoute | typeof apiIndexDirectoryRoute>(route: R) =>
  Page.template(route, (page, ui) => apiIndexPage(ui, page.data))

export const app = WebRouter.define({
  router: DocsRouter,
  pages: {
    overview: {
      head: Page.head(indexRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...(page._tag === "Ready" ? pageHead("/", page.data.title, page.data.description) : {}),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: Page.template(indexRoute, (_, ui) => overview(ui)) },
    },
    docs: {
      head: Page.head(docsRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...articleHead(page),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: Page.template(docsRoute, (page, ui) => articlePage(ui, page.data)) },
    },
    "docs-directory": {
      head: Page.head(docsDirectoryRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...articleHead(page),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: Page.template(docsDirectoryRoute, (page, ui) => articlePage(ui, page.data)) },
    },
    article: {
      head: Page.head(articleRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...articleHead(page),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: Page.template(articleRoute, (page, ui) => articlePage(ui, page.data)) },
    },
    "article-directory": {
      head: Page.head(directoryRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...articleHead(page),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: Page.template(directoryRoute, (page, ui) => articlePage(ui, page.data)) },
    },
    api: {
      head: Page.head(apiIndexRoute, documentHead, (_, { preferences }, { theme }) => ({
        ...apiHead(),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: apiIndex(apiIndexRoute) },
    },
    "api-directory": {
      head: Page.head(apiIndexDirectoryRoute, documentHead, (_, { preferences }, { theme }) => ({
        ...apiHead(),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: apiIndex(apiIndexDirectoryRoute) },
    },
    "api-module": {
      head: Page.head(apiModuleRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...moduleHead(page),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: apiModule(apiModuleRoute) },
    },
    "api-module-directory": {
      head: Page.head(apiModuleDirectoryRoute, documentHead, (page, { preferences }, { theme }) => ({
        ...moduleHead(page),
        htmlAttributes: documentAttributes(preferences, theme),
      })),
      views: { ready: apiModule(apiModuleDirectoryRoute) },
    },
  },
  screens: {
    notFound: missing,
    error: failure,
    loading: Page.screen((_, ui) => ui.el("p", { role: "status" }, "Loading documentation…")),
  },
})
