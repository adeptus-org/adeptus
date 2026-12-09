import { Context, Layer } from "effect"
import type { Fiber } from "effect"
import type { CacheRead } from "../store/Store"
import type { LoadErrorData } from "./screen/State"

// What the app chose for this router that the engine's pieces read: whether a screen's
// resources are delivered to it (not on a server's render), and who hears each load.

export class EngineConfig extends Context.Service<EngineConfig, {
  readonly delivers: boolean
  readonly onResourceStarted: ((key: string, answer: Fiber.Fiber<CacheRead, LoadErrorData>) => void) | undefined
}>()("effect-router/router/EngineConfig") {}

export const layer = (config: EngineConfig["Service"]) => Layer.succeed(EngineConfig, config)
