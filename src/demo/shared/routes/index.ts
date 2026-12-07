import type { RoutesOf } from "../../../router"
import { activity } from "./activity"
import { catalog } from "./catalog"
import { inbox } from "./inbox"
import { projectLayout } from "./project"

export { activity } from "./activity"
export { catalog } from "./catalog"
export { inbox } from "./inbox"
export { project, projectEdit, projectLayout, projectOwner, ProjectSection } from "./project"

/** The route tree: what the app's router is built from, on the client and on a server. */
export const routes = [catalog, projectLayout, activity, inbox] as const
/** Every route, the layout's children included: what the router's screens are typed by. */
export type AppRoute = RoutesOf<(typeof routes)[number]>
