import { Effect } from "effect"
import { ServerActions } from "@adeptus/core/server"
import { detail, refresh } from "./app"
import { MarketDetail } from "./data"

/** Refresh asks Coinbase for the quote again: a failure is the form's to show. After a
 * success the browser reads the summary and its trades again in place (the page's
 * `invalidates`), and a form
 * posted without JavaScript gets the page back. */
export default [
  ServerActions.bind(detail, "refresh", refresh, ({ params }) =>
    MarketDetail.get(params).pipe(Effect.catchTag("InvalidQueryArgs", Effect.die)),
  ),
]
