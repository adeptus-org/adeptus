import { Effect } from "effect"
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
  return Effect.runPromise(handle(request))
}
