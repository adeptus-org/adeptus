import { Context, Data, Effect, Layer } from "effect"
import type { Fiber, Option } from "effect"
import type { DataKey, ScreenId } from "../Ids"
import type { AnyRouteQuery } from "../query/RouteQuery"
import type { Hydrate } from "./firstscreen/Shipped"
import type { Chain, MountedRoute } from "../route/Route"
import type { CacheRead } from "../store/Store"
import type { LevelRead } from "./reads/Shapes"
import type { LoadErrorData } from "./screen/State"

/** The server already authorized the request and built its branch. These
 * contexts stay on the server and are reused for the first render. */
export interface ServerRender {
  readonly prepared: Chain
  readonly given: ReadonlyMap<MountedRoute, Context.Context<never>>
  readonly resourceStarted: (
    key: DataKey,
  ) => { readonly asked: AnyRouteQuery; readonly fiber: Fiber.Fiber<CacheRead, LoadErrorData> } | undefined
  readonly onResourceStarted: (
    key: DataKey,
    asked: AnyRouteQuery,
    answer: Fiber.Fiber<CacheRead, LoadErrorData>,
  ) => void
  readonly onScreenReads: (screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void
}

export type Startup = Data.TaggedEnum<{
  Client: { readonly hydrate: Option.Option<Hydrate> }
  Server: ServerRender
}>
export const Startup = /*#__PURE__*/ Data.taggedEnum<Startup>()

export class EngineConfig
  extends /*#__PURE__*/ Context.Service<
    EngineConfig,
    {
      readonly routes: ReadonlyArray<MountedRoute>
      /** The address the router started at: its first screen's. */
      readonly initialUrl: URL
      /** Whether an address is the router's: of this origin, and of one of its routes. */
      readonly claims: (url: URL) => boolean
      readonly server: Option.Option<ServerRender>
    }
  >()("adeptus/router/EngineConfig") {}

export const piece = (config: EngineConfig["Service"]) => Effect.succeed(Context.make(EngineConfig, config))

/** The piece made alone, as a Layer. */
export const layer = (config: EngineConfig["Service"]) => Layer.succeed(EngineConfig, config)
