import { Effect, Match, Stream } from "effect"
import { Page } from "@adeptus/core/web"
import { Button } from "@adeptus/ui/button"
import { LiveFeed, running, type LiveState } from "./live"
import { MarketFeed } from "./ticker"
import { marketHeading, marketLink, usd, utc } from "./ui"

/** Runs one session's stream for as long as its element is on screen: removing the
 * element, or drawing it for another session, closes the socket. */
const followFeed = Page.ref<HTMLElement, { readonly id: string; readonly session: number }>()(
  (_element, { id, session }) =>
    Effect.gen(function* () {
      const feed = yield* LiveFeed
      yield* MarketFeed(id).pipe(
        Stream.runForEach((tick) => feed.record(session, tick)),
        Effect.catch((error) => feed.fail(session, error)),
      )
    }),
)

const statusText = (state: LiveState) =>
  Match.value(state.phase).pipe(
    Match.when("connecting", () => "Connecting…"),
    Match.when("live", () => "Live"),
    Match.when("failed", () => "Connection lost"),
    Match.when("paused", () => "Feed stopped"),
    Match.exhaustive,
  )

const tally = (count: number) =>
  count === 0 ? "" : `${count} ${count === 1 ? "event received" : "events received"} · Last 12 trades`

/** The live panel: drawn again from the session's state after each trade. */
const LiveTicker = Page.component(
  {
    state: () => ({ toggle: Button.local({ id: "live-toggle" }) }),
    uses: { feed: LiveFeed },
    follows: ({ feed }) => ({ live: feed.state }),
  },
  ({ id }: { readonly id: string }, { feed }, ui, { live }) => {
    const { el } = ui
    const { toggle } = ui.state.value
    const columns = ["Time (UTC)", `Price · ${id.split("-")[1]}`, "Trade ID"]
    const shown = live.ticks.length > 0
    return el(
      "section",
      {
        class: "panel live-panel",
        "data-testid": "live",
        "data-market": id,
        "data-state": live.phase,
        "data-count": String(live.count),
        ref: running(live) ? followFeed({ id, session: live.session }) : undefined,
      },
      el(
        "div",
        { class: "live-tools" },
        el("span", { class: "stream-status", role: "status" }, statusText(live)),
        toggle.render({}, () =>
          Button.Root(
            ui,
            toggle,
            { attrs: { class: "secondary", on: { click: () => (running(live) ? feed.stop : feed.reconnect) } } },
            running(live) ? "Stop" : "Reconnect",
          ),
        ),
      ),
      el("p", { class: "problem", role: "alert" }, live.phase === "failed" ? live.problem : ""),
      el("p", { class: "muted tally" }, tally(live.count)),
      el("p", { class: "muted empty", hidden: shown || !running(live) }, "Waiting for the first trade…"),
      el(
        "table",
        { class: "trades", hidden: !shown },
        el("thead", {}, el("tr", {}, ...columns.map((title) => el("th", { scope: "col" }, title)))),
        el(
          "tbody",
          {},
          ...live.ticks.map((tick) =>
            el(
              "tr",
              { key: tick.trade_id, "data-trade-id": tick.trade_id },
              el("td", {}, utc(tick.time)),
              el("td", {}, usd.format(Number(tick.price))),
              el("td", {}, String(tick.trade_id)),
            ),
          ),
        ),
      ),
    )
  },
)

export interface LiveLinks {
  readonly catalog: string
  readonly summary: string
}

/** A market's trades as they happen. The socket belongs to the mounted panel; the
 * server only draws the page around it. */
export const liveView = (ui: Page.TemplateUI, id: string, links: LiveLinks) => {
  const { el } = ui
  return el(
    "section",
    { class: "page" },
    marketLink(ui, links.catalog, "← All markets", "markets", "back"),
    el(
      "header",
      { class: "intro" },
      el("p", { class: "kicker" }, "Coinbase Exchange · WebSocket"),
      marketHeading(el, `${id} live`),
    ),
    LiveTicker(ui, { id }),
    marketLink(ui, links.summary, "View 24-hour summary →", "view-summary", "text-link"),
  )
}
