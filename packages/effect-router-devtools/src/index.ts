/**
 * Declarative DevTools for `effect-router`, built with `effect-router/template`
 * (`Page.component`, `SubscriptionRef`) and `effect-router-ui` headless primitives
 * (`Tabs`, `SegmentedControl`, `Switch`).
 */
export * as Devtools from "./Devtools"
export * as Panel from "./Panel"
export * as Popout from "./Popout"
export { DevtoolsStore, makeStore } from "./Store"
export type { DevtoolsControls, DevtoolsStoreShape, TimelineEntry } from "./Store"
