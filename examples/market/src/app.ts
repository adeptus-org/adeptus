import { Effect, Match, Schema } from "effect"
import { FormAction, Route, type QueryContext } from "@adeptus/core"
import { App, Page, RouterStatus, type ErrorViewProps } from "@adeptus/core/web"
import { catalogView } from "./catalog.view"
import {
  marketDetailEndpoint,
  MarketDetail,
  marketListEndpoint,
  MarketList,
  marketTradesEndpoint,
  MarketTrades,
} from "./data"
import { detailView, tradesBranches } from "./detail.view"
import { LiveFeed } from "./live"
import { liveView } from "./live.view"
import { MarketDetails, MarketError, MarketId } from "./market"
import { errorView, loadingView, notFoundView } from "./ui"

/** The reads the browser makes once the first screen is on display. */
export const queries = [marketListEndpoint, marketDetailEndpoint, marketTradesEndpoint]

/** A market's own failure says its status: not found and too many requests as they
 * are, a timeout 504, anything else 502. */
export const marketStatus = (error: MarketError) =>
  error.status === 404 || error.status === 429 ? error.status : error.kind === "timeout" ? 504 : 502

const title = (heading: string) => ({ title: `${heading} · Adeptus` })

/** Reads the quote again. Without JavaScript the browser posts the form and gets the
 * page back; with it, the summary and its trades are read again in place. */
export const refresh = FormAction.define({
  input: Schema.Struct({}),
  success: MarketDetails,
  error: MarketError,
})

export const catalog = Page.define({
  path: "/public-demo/",
  search: { q: Schema.optional(Schema.String) },
  // All filters use the same remote list. The view filters it while drawing.
  query: () => Route.query(MarketList, {}),
  persist: true,
  commit: "immediate",
  errorStatus: marketStatus,
  head: () => title("USD markets"),
  view: (page, ui): Page.TemplateRoot =>
    catalogView(ui, page.data, page.search.q ?? "", {
      filter: page.hrefSelf(),
      detail: (id) => page.href(detail, { id }),
      live: (id) => page.href(live, { id }),
    }),
})

const RefreshFeedback = Page.component(
  {
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ refresh: status.action(detail, "refresh") }),
  },
  ({ intent }: { readonly intent: { readonly name: string; readonly value: string } }, _, { el }, { refresh }) =>
    el(
      "span",
      { class: "refresh-feedback" },
      el(
        "span",
        { class: "action-feedback", role: "status", "data-testid": "action-feedback", "data-state": refresh._tag },
        Match.valueTags(refresh, {
          Idle: () => "",
          Pending: () => "Refreshing…",
          Invalid: () => "The refresh was not valid.",
          Refused: ({ error }) => error.message,
          Failed: ({ message }) => message,
          Succeeded: () => "",
        }),
      ),
      el(
        "button",
        {
          ...intent,
          class: "secondary",
          hidden: refresh._tag !== "Refused" && refresh._tag !== "Failed",
          "data-testid": "retry-action",
        },
        "Retry",
      ),
    ),
)

export const detail = Page.define({
  path: "/public-demo/item/:id",
  params: { id: MarketId },
  query: ({ params }: QueryContext<{ readonly id: string }>) => Route.query(MarketDetail, params),
  resources: ({ data }) => ({ trades: Route.query(MarketTrades, { id: data.market.id }) }),
  persist: true,
  // The same contract is bound on the server in detail.actions.server.ts. After it
  // succeeds, the quote and the trades are read again, past their freshness.
  actions: ({ action }) => ({
    refresh: action({
      ...refresh,
      invalidates: ({ params }) => [Route.query(MarketDetail, params), Route.query(MarketTrades, params)],
    }),
  }),
  errorStatus: marketStatus,
  // Typed by what it reads: inferring it from the page would hide the callback actions' data.
  head: (page: { readonly data: MarketDetails }) => title(page.data.market.id),
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    detailView(ui, page.data, {
      catalog: page.href(catalog),
      live: page.href(live, { id: page.data.market.id }),
      self: page.hrefSelf(),
      refresh: ui.el("button", { ...page.intent("refresh"), class: "secondary" }, "Refresh quote"),
      feedback: RefreshFeedback(ui, { intent: page.intent("refresh") }),
      trades: ui.stream(page.resources.trades, tradesBranches(ui, page.data.market), { "data-testid": "trades" }),
    }),
})

export const live = Page.define({
  path: "/public-demo/live/:id",
  params: { id: MarketId },
  // A synchronous, client-only load. The socket belongs to the mounted view.
  load: ({ params }) => Effect.succeed(params.id),
  commit: "immediate",
  provides: LiveFeed.layer,
  head: (page) => title(`${page.data} live`),
  view: (page, ui): Page.TemplateRoot<LiveFeed, LiveFeed> =>
    liveView(ui, page.data, {
      catalog: page.href(catalog),
      summary: page.href(detail, { id: page.data }),
    }),
})

// The catalog has one address. Its older ones keep the filter and send the reader there.
const toCatalog = ({ url }: { readonly url: URL }) => Route.redirect(catalog.id + url.search + url.hash)
const opening = (_: unknown, { el }: Page.TemplateUI) => el("p", { role: "status" }, "Opening the catalog…")
const root = Page.define({ path: "/", guard: toCatalog, view: opening })
const canonical = Page.define({ path: "/public-demo", guard: toCatalog, view: opening })

export const app = App.define({
  pages: [root, canonical, catalog, detail, live],
  screens: {
    error: Page.screen<ErrorViewProps<MarketError>>((page, ui) =>
      errorView(ui, page.error, page.retry, page.href(catalog)),
    ),
    loading: Page.screen((_, ui) => loadingView(ui)),
    notFound: Page.screen((page, ui) => notFoundView(ui, page.href(catalog))),
  },
})
