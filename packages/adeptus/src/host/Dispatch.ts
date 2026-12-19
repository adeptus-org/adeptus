import { Boolean as Bool, Match, Option, Predicate, Schema } from "effect"
import { matchesPrefix } from "./Prefix"
import { Accept, listed } from "../server/HeaderLists"

const callable = <F extends (...args: Array<never>) => unknown>() =>
  Schema.declare<F>((value): value is F => Predicate.isFunction(value))

/** Validate the module from Vite or a dynamic import at the server boundary. */
const Entry = /*#__PURE__*/ Schema.Struct({
  apiPrefixes: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(Schema.String)),
  render: callable<(request: Request, template: string) => Response | Promise<Response>>(),
  handleRequest:
    /*#__PURE__*/ Schema.optional(
      callable<
        (request: Request, template: () => Promise<string>) => Response | undefined | Promise<Response | undefined>
      >(),
    ),
  dispose: /*#__PURE__*/ Schema.optional(callable<() => void | Promise<void>>()),
  /** Forgets the documents it keeps of these paths. */
  revalidate: /*#__PURE__*/ Schema.optional(callable<(paths: ReadonlyArray<string>) => void | Promise<void>>()),
  /** The path patterns of the app's pages, to keep them out of the endpoint prefixes. */
  pages: /*#__PURE__*/ Schema.optional(/*#__PURE__*/ Schema.Array(Schema.String)),
})

/** What a host serves: the module of a build's server entry, with its `render`, and
 * the `handleRequest`, `dispose`, `revalidate`, API prefixes and page patterns it may
 * export. `dispose` releases its application-scoped services.
 *
 * @since 0.1.0
 * @category Hosting
 */
export type ServerEntry = typeof Entry.Type
export const serverModule = /*#__PURE__*/ Schema.decodeUnknownSync(Entry)

/**
 * How a host splits its requests between the app's endpoints and its documents.
 *
 * @since 0.1.0
 * @category Hosting
 */
export interface DispatchOptions {
  /** Endpoint mounts, checked before asset extensions and Accept. Replaces ["/api", "/_data"]. */
  readonly apiPrefixes?: ReadonlyArray<string>
}

export const defaultPrefixes = ["/api", "/_data"] as const

/** A page whose path an endpoint prefix owns: its documents would answer 404. */
export class PageUnderEndpoint
  extends /*#__PURE__*/ Schema.TaggedError<PageUnderEndpoint>()("PageUnderEndpoint", {
    page: Schema.String,
    prefix: Schema.String,
  })
{
  override get message() {
    return (
      `The page ${this.page} is under the endpoint prefix ${this.prefix}, which never renders documents. ` +
      `Move the page, or set apiPrefixes to the prefixes your endpoints use (["/api", "/_data"] by default).`
    )
  }
}

/** The literal part of a path pattern, before its first parameter or wildcard. */
const literalOf = (pattern: string) => {
  const segments = pattern.split("/")
  const dynamic = segments.findIndex((segment) => segment.startsWith(":") || segment.includes("*"))
  return (dynamic === -1 ? segments : segments.slice(0, dynamic)).join("/") || "/"
}

/** Refuse, before serving, a page that an endpoint prefix would shadow. */
export function checkPages(entry: Pick<ServerEntry, "apiPrefixes" | "pages">, options: DispatchOptions): void {
  const prefixes = [...(options.apiPrefixes ?? defaultPrefixes), ...(entry.apiPrefixes ?? [])]
  for (const page of entry.pages ?? []) {
    const literal = literalOf(page)
    const prefix = prefixes.find((prefix) => matchesPrefix(literal, prefix))
    if (prefix !== undefined) throw new PageUnderEndpoint({ page, prefix })
  }
}
/** Vite's and the build's own files: never a page. */
const buildFile = /^\/(?:@|src\/|assets\/|node_modules\/)/
/** A last segment with an extension, as a file has: `/robots.txt`, or a page's `/docs/v1.2`. */
export const fileLike = (path: string) => /\.[a-z0-9]+$/i.test(path)

type Target = "endpoint" | "document" | "pass"

/** Only a document can fall through to SSR. Unknown paths within an API stay 404,
 * even if the browser asked for HTML. Vite keeps its assets and other middleware. */
export const targetFor = (
  url: URL,
  method: string,
  accept: string | null,
  options: DispatchOptions,
  entry?: Pick<ServerEntry, "apiPrefixes">,
): Target =>
  Match.value(url.pathname).pipe(
    Match.withReturnType<Target>(),
    Match.when(
      (path) =>
        (options.apiPrefixes ?? defaultPrefixes).some((prefix) => matchesPrefix(path, prefix)) ||
        entry?.apiPrefixes?.some((prefix) => matchesPrefix(path, prefix)) === true,
      () => "endpoint",
    ),
    Match.when(
      (path) => buildFile.test(path),
      () => "pass",
    ),
    Match.when(
      () => method !== "GET" && method !== "HEAD",
      () => "endpoint",
    ),
    // A file-like path is a document only for a browser asking for HTML by name: an
    // image or a script asks for */* too. Hosts serve a file of that name first.
    Match.when(
      (path) => fileLike(path),
      () => (listed(Accept, accept ?? "").some((type) => type === "text/html") ? "document" : "pass"),
    ),
    Match.when(
      () => listed(Accept, accept ?? "*/*").some((type) => type === "text/html" || type === "*/*"),
      () => "document",
    ),
    Match.orElse(() => "pass"),
  )

export const respond = async (
  request: Request,
  entry: ServerEntry,
  template: () => Promise<string>,
  target: Target,
): Promise<Response> =>
  Option.match(Option.fromUndefinedOr(await entry.handleRequest?.(request, template)), {
    onSome: (response) => response,
    onNone: () =>
      Bool.match(target === "document", {
        onTrue: async () => entry.render(request, await template()),
        onFalse: () => new Response(null, { status: 404 }),
      }),
  })

/**
 * Dispatch application endpoints first. Load the HTML shell only if the response needs it.
 *
 * @since 0.2.0
 * @category Hosting
 */
export function dispatch(
  request: Request,
  entry: ServerEntry,
  template: () => Promise<string>,
  options: DispatchOptions = {},
): Promise<Response> {
  return respond(
    request,
    entry,
    template,
    targetFor(new URL(request.url), request.method, request.headers.get("accept"), options, entry),
  )
}
