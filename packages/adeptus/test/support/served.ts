import { Effect, Layer } from "effect"
import { DocumentShell } from "../../src/server"
import type { InvalidShell } from "../../src/server"

export { DocumentShell }

/** A handler with its document shell provided: a shell that does not parse is the test's bug. */
export const served =
  <R>(
    handle: (request: Request) => Effect.Effect<Response, never, R>,
    shell: Layer.Layer<DocumentShell, InvalidShell>,
  ) =>
  (request: Request): Effect.Effect<Response, never, Exclude<R, DocumentShell>> =>
    Effect.provide(handle(request), Layer.orDie(shell))
