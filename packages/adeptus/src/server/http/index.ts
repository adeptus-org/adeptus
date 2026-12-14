import { Boolean as Bool } from "effect"
import { matchesPrefix } from "../../http/Prefix"

export { queryRoute, type Authorize } from "./QueryRoute"

/** Give a fully provided HttpRouter.toWebHandler its own part of the URL space.
 * The prefix stays on the request. Outside it the document host can continue
 * synchronously. Within it, even a 404 belongs to the API. */
export const mount = (prefix: `/${string}`, api: {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}) => ({
  handleRequest: (request: Request) => Bool.match(matchesPrefix(new URL(request.url).pathname, prefix), {
    onTrue: () => api.handler(request),
    onFalse: () => undefined,
  }),
  dispose: api.dispose,
})
