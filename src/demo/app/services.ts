import { Layer } from "effect"
import { ProjectApiFake } from "../playground/api.fake"
import { InboxOf } from "./inbox/queries"
import { MembersOf, NotesOf, OwnerOf, ProjectById, ProjectWithOwner } from "./projects/queries"
import { SessionLive } from "./session"

/** Every query the routes read, over the app's API (`ProjectApi`): the same on the
 * client and on a server. */
export const Queries = Layer.provideMerge(
  ProjectWithOwner.layer,
  Layer.mergeAll(ProjectById.layer, NotesOf.layer, MembersOf.layer, OwnerOf.layer, InboxOf.layer),
)

/**
 * What the routes ask for in the browser: the queries and the API they read (the
 * demo's, over its Vite backend), and the session the router follows. What that API
 * reads of the playground (the next scenario, who is signed in, whether Alice's answer
 * is held) is the entry's to give.
 */
export const ClientServices = Layer.merge(Queries.pipe(Layer.provideMerge(ProjectApiFake)), SessionLive)
