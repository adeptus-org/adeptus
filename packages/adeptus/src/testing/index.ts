/**
 * An app under test, without a browser, Vite or a port: its router over a history in
 * memory (`Testing.router`), and its server answering documents, forms and queries in
 * process (`Testing.server`). Both are scoped Effects that follow Effect's `Clock`, for
 * `it.effect` of `@effect/vitest` or `Effect.runPromise` with `Effect.scoped`.
 */
import { router } from "./TestRouter"
import { server } from "./TestServer"

export type { RouterGround, RouterOptions } from "./TestRouter"
export type { ServerGround, ServerOptions, TestServer } from "./TestServer"

/** An app under test: `router` navigates it in memory, `server` answers its requests
 * in process.
 *
 * @since 0.2.0
 * @category Testing
 */
export const Testing = { router, server }
