import { Effect, Match, Schema } from "effect"
import { FormAction, Route, type QueryContext } from "@adeptus/core"
import { App, Page, RouterStatus, type ErrorViewProps } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { catalogView } from "./catalog.view"
import {
  marketDetailEndpoint,
  MarketDetail,
  marketListEndpoint,
  MarketList,
  marketTradesEndpoint,
  MarketTrades,
} from "./data"
import { detailView, tradesBranches, TradesRetry } from "./detail.view"
import { LiveFeed } from "./live"
import { liveView } from "./live.view"
import { MarketDetails, MarketFailure, MarketId, type MarketError } from "./market"
import { errorView, loadingView, notFoundView } from "./ui"

/** The reads the browser makes once the first screen is on display. */
export const queries = [marketListEndpoint, marketDetailEndpoint, marketTradesEndpoint]

const title = (heading: string) => ({ title: `${heading} · Adeptus` })

/** Reads the quote again. Without JavaScript the browser posts the form and gets the
 * page back; with it, the summary and its trades are read again in place. */
export const refresh = FormAction.define({
  input: Schema.Struct({}),
  success: MarketDetails,
  error: MarketFailure,
})

export const catalog = Page.define({
  path: "/public-demo/",
  search: { q: Schema.optional(Schema.String) },
  // All filters use the same remote list. The view filters it while drawing.
  query: () => Route.query(MarketList, {}),
  persist: true,
  commit: "immediate",
  head: () => title("USD markets"),
  view: (page, ui): Page.TemplateRoot<RouterStatus> =>
    catalogView(ui, page.data, page.search.q ?? "", {
      filter: page.hrefSelf(),
      detail: (id) => page.href(detail, { id }),
      live: (id) => page.href(live, { id }),
    }),
})

type Intent = { readonly name: string; readonly value: string }

/** The refresh form's submit button, named by the page's `refresh` intent. */
const RefreshQuote = Page.component(
  { state: () => ({ submit: Button.local({ id: "refresh-quote", type: "submit" }) }) },
  ({ intent }: { readonly intent: Intent }, _, ui) => {
    const { submit } = ui.state.value
    return submit.render({}, () =>
      Button.Root(ui, submit, { attrs: { ...intent, class: "secondary" } }, "Refresh quote"),
    )
  },
)

const RefreshFeedback = Page.component(
  {
    state: () => ({ again: Button.local({ id: "retry-refresh", type: "submit" }) }),
    uses: { status: RouterStatus },
    follows: ({ status }) => ({ refresh: status.action(detail, "refresh") }),
  },
  ({ intent }: { readonly intent: Intent }, _, ui, { refresh }) => {
    const { el } = ui
    const { again } = ui.state.value
    return el(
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
      again.render({}, () =>
        Button.Root(
          ui,
          again,
          {
            attrs: {
              ...intent,
              class: "secondary",
              hidden: refresh._tag !== "Refused" && refresh._tag !== "Failed",
              "data-testid": "retry-action",
            },
          },
          "Retry",
        ),
      ),
    )
  },
)

export const detail = Page.define({
  path: "/public-demo/item/:id",
  params: { id: MarketId },
  query: ({ params }: QueryContext<{ readonly id: string }>) => Route.query(MarketDetail, params),
  resources: ({ data }) => ({ trades: Route.query(MarketTrades, { id: data.market.id }) }),
  persist: true,
  provides: TradesRetry.layer,
  // The same contract is bound on the server in detail.actions.server.ts. After it
  // succeeds, the quote and the trades are read again, past their freshness.
  actions: ({ action }) => ({
    refresh: action({
      ...refresh,
      invalidates: ({ params }) => [Route.query(MarketDetail, params), Route.query(MarketTrades, params)],
    }),
  }),
  head: (page) => (page._tag === "Ready" ? title(page.data.market.id) : {}),
  view: (page, ui): Page.TemplateRoot<RouterStatus | TradesRetry, TradesRetry> =>
    detailView<RouterStatus | TradesRetry, TradesRetry>(ui, page.data, {
      catalog: page.href(catalog),
      live: page.href(live, { id: page.data.market.id }),
      self: page.hrefSelf(),
      refresh: RefreshQuote(ui, { intent: page.intent("refresh") }),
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
  head: (page) => (page._tag === "Ready" ? title(`${page.data} live`) : {}),
  view: (page, ui): Page.TemplateRoot<LiveFeed | RouterStatus, LiveFeed> =>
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
    error: Page.screen<ErrorViewProps<MarketError>>()((page, ui) =>
      errorView(ui, page.error, page.retry, page.href(catalog)),
    ),
    loading: Page.screen((_, ui) => loadingView(ui)),
    notFound: Page.screen()((page, ui) => notFoundView(ui, page.href(catalog))),
  },
})
