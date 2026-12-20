import type { Effect } from "effect"
import { Transport } from "../src"

export const path: Effect.Effect<string> = Transport.eventSourceUrl("/api/events")
