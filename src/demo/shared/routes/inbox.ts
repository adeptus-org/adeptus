import { Route } from "../../../router"
import { InboxOf } from "../queries/inbox"

/** The inbox of whoever is signed in (the panel switches Alice and Bob). Its query's
 * arguments say nothing of who: the router keeps each session's entries apart. */
export const inbox = Route.define("/inbox", {
  id: "inbox",
  load: () => Route.query(InboxOf, {}),
  commit: "immediate",
})
