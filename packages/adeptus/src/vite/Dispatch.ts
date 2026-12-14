import { Boolean as Bool, Match, Option, Predicate, Schema } from "effect"
import { matchesPrefix } from "../http/Prefix"
import { Accept, listed } from "../server/HeaderLists"

const callable = <F extends (...args: Array<never>) => unknown>() =>
  Schema.declare<F>((value): value is F => Predicate.isFunction(value))

/** Validate the module from Vite or a dynamic import at the server boundary. */
const Entry = Schema.Struct({
  apiPrefixes: Schema.optional(Schema.Array(Schema.String)),
  render: callable<(request: Request, template: string) => Response | Promise<Response>>(),
  handleRequest: Schema.optional(callable<(request: Request, template: () => Promise<string>) =>
    Response | undefined | Promise<Response | undefined>>()),
  dispose: Schema.optional(callable<() => void | Promise<void>>()),
})

/** A server entry may export a disposer for its application-scoped services. */
export type ServerEntry = typeof Entry.Type
export const serverModule = Schema.decodeUnknownSync(Entry)

export interface DispatchOptions {
  /** Endpoint mounts, checked before asset extensions and Accept. Replaces ["/api", "/_data"]. */
  readonly apiPrefixes?: ReadonlyArray<string>
}

const defaultPrefixes = ["/api", "/_data"]
/** Vite's and the build's own files: never a page. */
const buildFile = /^\/(?:@|src\/|assets\/|node_modules\/)/
/** A last segment with an extension, as a file has: `/robots.txt`, or a page's `/docs/v1.2`. */
export const fileLike = (path: string) => /\.[a-z0-9]+$/i.test(path)

type Target = "endpoint" | "document" | "pass"

/** Only a document can fall through to SSR. Unknown paths within an API stay 404,
 * even if the browser asked for HTML. Vite keeps its assets and other middleware. */
export const targetFor = (
  url: URL, method: string, accept: string | null, options: DispatchOptions, entry?: Pick<ServerEntry, "apiPrefixes">,
): Target =>
  Match.value(url.pathname).pipe(
    Match.withReturnType<Target>(),
    Match.when(path => (options.apiPrefixes ?? defaultPrefixes).some(prefix => matchesPrefix(path, prefix)) ||
      entry?.apiPrefixes?.some(prefix => matchesPrefix(path, prefix)) === true, () => "endpoint"),
    Match.when(path => buildFile.test(path), () => "pass"),
    Match.when(() => method !== "GET" && method !== "HEAD", () => "endpoint"),
    // A file-like path is a document only for a browser asking for HTML by name: an
    // image or a script asks for */* too. Hosts serve a file of that name first.
    Match.when(path => fileLike(path), () =>
      listed(Accept, accept ?? "").some(type => type === "text/html") ? "document" : "pass"),
    Match.when(() => listed(Accept, accept ?? "*/*").some(type => type === "text/html" || type === "*/*"), () => "document"),
    Match.orElse(() => "pass"),
  )

export const respond = async (request: Request, entry: ServerEntry, template: () => Promise<string>, target: Target): Promise<Response> =>
  Option.match(Option.fromUndefinedOr(await entry.handleRequest?.(request, template)), {
    onSome: response => response,
    onNone: () => Bool.match(target === "document", {
      onTrue: async () => entry.render(request, await template()),
      onFalse: () => new Response(null, { status: 404 }),
    }),
  })

/** Dispatch application endpoints first. Load the HTML shell only if the response needs it. */
export function dispatch(request: Request, entry: ServerEntry, template: () => Promise<string>, options: DispatchOptions = {}): Promise<Response> {
  return respond(request, entry, template, targetFor(new URL(request.url), request.method, request.headers.get("accept"), options, entry))
}
