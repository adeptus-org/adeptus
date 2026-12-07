import { Layer } from "effect"
import { InboxOf } from "./inbox"
import { MembersOf, NotesOf, OwnerOf, ProjectById, ProjectWithOwner } from "./project"

export { InboxOf } from "./inbox"
export { MembersOf, NotesOf, OwnerOf, ProjectById, ProjectOwner, ProjectWithOwner } from "./project"

/** Every query of the demo, over the API. */
export const QueriesLive = Layer.provideMerge(
  ProjectWithOwner.layer,
  Layer.mergeAll(ProjectById.layer, NotesOf.layer, MembersOf.layer, OwnerOf.layer, InboxOf.layer),
)
