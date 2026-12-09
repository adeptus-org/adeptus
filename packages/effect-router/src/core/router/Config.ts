import { Context, Layer } from "effect"
import type { Fiber } from "effect"
import type { ScreenId } from "../Ids"
import type { MountedRoute } from "../route/Route"
import type { CacheRead } from "../store/Store"
import type { LevelRead } from "./reads/Loads"
import type { LoadErrorData } from "./screen/State"

// What the app chose for this router that the engine's pieces read: its routes, which
// addresses are its own, whether a screen's resources are delivered to it (not on a
// server's render), and who hears each load and each screen's reads.

export class EngineConfig extends Context.Service<EngineConfig, {
  readonly routes: ReadonlyArray<MountedRoute>
  /** The address the router started at: its first screen's. */
  readonly initialUrl: URL
  /** Whether an address is the router's: of this origin, and of one of its routes. */
  readonly claims: (url: URL) => boolean
  readonly delivers: boolean
  readonly onResourceStarted: ((key: string, answer: Fiber.Fiber<CacheRead, LoadErrorData>) => void) | undefined
  readonly onScreenReads: ((screenId: ScreenId, reads: ReadonlyArray<LevelRead>) => void) | undefined
}>()("effect-router/router/EngineConfig") {}

export const layer = (config: EngineConfig["Service"]) => Layer.succeed(EngineConfig, config)
