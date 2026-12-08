import { Effect } from "effect"
import { Session } from "../router"
import { ServerRouter } from "../router/server"
import { app } from "./app"

export function render(request: Request, template: string): Promise<Response> {
  const handle = ServerRouter.handler(app, {
    template,
    status: ({ screen }) => {
      if (screen._tag !== "Failed" || screen.error._tag !== "LoadFailed") return
      const error = screen.error.error
      if (error._tag !== "MarketError") return
      if (error.status === 404 || error.status === 429) return error.status
      return error.kind === "timeout" ? 504 : 502
    },
  })
  // The public demo has no session: every request is the same anonymous reader.
  return Effect.runPromise(handle(request).pipe(Effect.provide(Session.anonymous)))
}
