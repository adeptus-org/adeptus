import { Effect, Layer, Schema } from "effect"
import { BrowserHost, Html } from "effect/ui/html"
import { MarketDetails, MarketTrades } from "../src/data"
import { detail } from "../src/app"
import { units, usd, utc } from "../src/ui"
import { ResourceState } from "@adeptus/core"
import { ViewRenderer } from "@adeptus/core/renderer"
import { renderer as templates } from "@adeptus/core/renderer/template"
import type { ReadyProps, View, ViewTools } from "@adeptus/core/web"

const DetailProps = Schema.Struct({ data: MarketDetails, trades: ResourceState(MarketTrades.success) })
type DetailProps = typeof DetailProps.Type

const MarketPage = Html.component({
  name: "MarketDetail",
  props: DetailProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const {
      data: { market, stats },
      trades,
    } = h.props
    const metric = (label: string, value: string) => h.div.class("metric").children(h.dt(label), h.dd(value))
    const columns = ["Time (UTC)", `Price · ${market.quote_currency}`, `Size · ${market.base_currency}`]
    const operations = () => {
      switch (trades._tag) {
        case "Loading":
          return h.p.class("muted").attr("role", "status").children("Loading trades…")
        case "Failed":
          return h.p.class("problem").attr("role", "alert").children(trades.error.message)
        case "Ready":
          return trades.value.length === 0
            ? h.p.class("muted").children("No trades yet for this market.")
            : h.table.class("trades").children(
                h.thead(h.tr(columns.map((label) => h.th.attr("scope", "col").children(label)))),
                h.tbody(
                  trades.value.map((trade) =>
                    h.tr
                      .key(String(trade.trade_id))
                      .attr("data-trade-id", String(trade.trade_id))
                      .children(
                        h.td(utc(trade.time)),
                        h.td(usd.format(Number(trade.price))),
                        h.td(units.format(Number(trade.size))),
                      ),
                  ),
                ),
              )
      }
    }
    return h.section
      .class("page")
      .attr("data-testid", "detail")
      .children(
        h.header.class("intro").children(h.p.class("kicker").children("24-hour summary"), h.h1(market.id)),
        h.div
          .class("panel")
          .children(
            h.dl
              .class("metrics")
              .children(
                metric(`Last price · ${market.quote_currency}`, usd.format(Number(stats.last))),
                metric("Low", usd.format(Number(stats.low))),
                metric("High", usd.format(Number(stats.high))),
                metric(`Volume · ${market.base_currency}`, units.format(Number(stats.volume))),
              ),
          ),
        h.section
          .class("panel recent")
          .children(
            h.h2("Recent trades"),
            h.div.attr("data-testid", "trades").attr("data-state", trades._tag).children(operations()),
          ),
      )
  },
})

type Detail = ReadyProps<typeof detail>
const input = ({ data, resources }: Pick<Detail, "data" | "resources">): DetailProps => ({
  data,
  trades: resources.trades,
})

// The same application draws the detail page on both platforms. Only its browser renderer changes.
const isDetail = <P extends ViewTools>(_view: View<P>, props: P): props is P & Detail =>
  "routeId" in props && props.routeId === detail.id

export const clientRenderer = (mounted: () => void, failed: (cause: unknown) => void) =>
  Layer.succeed(ViewRenderer, {
    render: templates.render,
    mount(view, props, existing) {
      if (!isDetail(view, props)) return templates.mount(view, props, existing)
      // Page.template emits router state. Effect UI's hydrator needs its own component state.
      const host = props.document.createElement("div")
      host.dataset.renderer = "effect-ui"
      let latest = input(props)
      let update: ((next: DetailProps) => void) | undefined
      props.onUpdate((next) => {
        latest = input(next)
        update?.(latest)
      })
      void Effect.runPromise(
        Effect.gen(function* () {
          const first = latest
          const root = yield* BrowserHost.mountEffect(MarketPage, first, host, { head: false })
          update = (next) => root.setProps(next)
          if (first !== latest) update(latest)
          mounted()
          yield* Effect.never
        }).pipe(Effect.scoped),
        { signal: props.signal },
      ).catch((error) => {
        if (!props.signal.aborted) failed(error)
      })
      return host
    },
  })
