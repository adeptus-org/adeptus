import { Route } from "@adeptus/core"
import { InboxOf } from "./queries"

/** The inbox of whoever is signed in (the panel switches Alice and Bob). Its query's
 * arguments say nothing of who: the router keeps each session's entries apart. */
export const inbox = Route.define({
  id: "inbox",
  query: () => Route.query(InboxOf, {}),
  commit: "immediate",
})
