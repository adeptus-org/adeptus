import { Clock, Context, Effect, HashMap, HashSet, Layer, Option, Ref, Schema, Scope } from "effect"
import { identity } from "effect/Function"
import { directivesOf, Seconds } from "../../core/cache/Freshness"

/** What a shared cache reads of a document's `Cache-Control`: whether anyone may keep
 * it, and for how long it is fresh and then served stale while it is drawn again. */
const SharedControl = /*#__PURE__*/ Schema.Struct({
  public: /*#__PURE__*/ Schema.optionalKey(/*#__PURE__*/ Schema.Literal(true)),
  private: /*#__PURE__*/ Schema.optionalKey(Schema.Unknown),
  "no-store": /*#__PURE__*/ Schema.optionalKey(Schema.Unknown),
  "no-cache": /*#__PURE__*/ Schema.optionalKey(Schema.Unknown),
  "max-age": /*#__PURE__*/ Schema.optionalKey(Seconds),
  "s-maxage": /*#__PURE__*/ Schema.optionalKey(Seconds),
  "stale-while-revalidate": /*#__PURE__*/ Schema.optionalKey(Seconds),
})
const decodeControl = /*#__PURE__*/ Schema.decodeUnknownOption(SharedControl)

/** How long a document may be kept, in milliseconds: fresh, then stale. */
interface Lifetime {
  readonly fresh: number
  readonly stale: number
}

/** A document anyone may keep: `public`, fresh for a while (`s-maxage`, else
 * `max-age`), and nothing that makes it one reader's (`private`, `no-store`,
 * `no-cache`, a cookie it sets, a `Vary` beyond encodings). */
const lifetimeOf = (response: Response): Option.Option<Lifetime> => {
  if (response.status !== 200 || response.headers.has("set-cookie")) return Option.none()
  const vary = response.headers.get("vary")
  if (vary !== null && vary.split(",").some((name) => name.trim().toLowerCase() !== "accept-encoding"))
    return Option.none()
  return Option.flatMap(
    decodeControl(Object.fromEntries(directivesOf(response.headers.get("cache-control") ?? ""))),
    (control) => {
      if (
        control.public !== true ||
        control.private !== undefined ||
        control["no-store"] !== undefined ||
        control["no-cache"] !== undefined
      ) {
        return Option.none()
      }
      const fresh = control["s-maxage"] ?? control["max-age"] ?? 0
      return fresh > 0
        ? Option.some({ fresh: fresh * 1000, stale: (control["stale-while-revalidate"] ?? 0) * 1000 })
        : Option.none()
    },
  )
}

/** A document as it was sent, and when its drawing started: its age counts from what it
 * read, not from when it was done. */
interface Kept {
  readonly status: number
  readonly headers: Array<[string, string]>
  readonly body: Uint8Array<ArrayBuffer>
  readonly at: number
  readonly lifetime: Lifetime
  /** The drawing it came from: one started later is newer. */
  readonly drawing: number
}

/** A drawing in flight: its path, and whether it may still be kept. A revalidation of
 * its path since it started makes what it read old. */
interface Drawing {
  readonly path: string
  readonly current: boolean
}

/** What memory keeps, and the drawings that may still add to it. */
interface Documents {
  readonly kept: HashMap.HashMap<string, Kept>
  readonly drawings: HashMap.HashMap<number, Drawing>
  /** The number the next drawing starts with. */
  readonly next: number
}

const responseOf = (kept: Kept, now: number) => {
  const headers = new Headers(kept.headers)
  headers.set("age", String(Math.floor(Math.max(0, now - kept.at) / 1000)))
  return new Response(kept.body, { status: kept.status, headers })
}

/** One address's documents: its path and its query, never its fragment. */
const keyOf = (url: URL) => url.pathname + url.search

type Draw<E, R> = (request: Request) => Effect.Effect<Response, E, R>

/** What keeps documents between requests: serves a kept one or draws it, and forgets
 * the documents of some paths (`revalidate`).
 *
 * @since 0.2.0
 * @category Server
 */
export interface KeptDocumentsShape {
  /** The document `request` asks for: a kept one while it is fresh; a stale one, within
   * its `stale-while-revalidate`, while it is drawn again behind it; else one drawn now,
   * kept if its headers let anyone keep it. */
  readonly serve: <E, R>(request: Request, draw: Draw<E, R>) => Effect.Effect<Response, E, R>
  /** Forget the documents of these paths, whatever their query: the next request for
   * one draws it anew, and none whose drawing started before is kept. What an action that changed
   * what they show calls. */
  readonly revalidate: (paths: ReadonlyArray<string>) => Effect.Effect<void>
}

/** Keeps nothing: every document is drawn for its request. */
const keepsNothing: KeptDocumentsShape = {
  serve: (request, draw) => draw(request),
  revalidate: () => Effect.void,
}

/** The documents a server keeps between requests, as a shared cache would: only those
 * whose headers say anyone may keep them. None unless a server is given `memory`.
 *
 * @since 0.2.0
 * @category Server
 */
export const KeptDocuments = /*#__PURE__*/ Context.Reference<KeptDocumentsShape>("adeptus/server/KeptDocuments", {
  defaultValue: () => keepsNothing,
})

/** How many documents a server keeps in memory: what `keepDocuments` of
 * `createServerEntry` takes, exported as `KeepDocuments`.
 *
 * @since 0.2.0
 * @category Server
 */
export interface MemoryOptions {
  /** How many documents are kept at most: past it, the one kept longest is forgotten. */
  readonly entries: number
}

/** Keeps documents in this process's memory, for as long as the server lives: a
 * drawing behind a stale one runs in the server's scope, never a request's. */
export const memory = (options: MemoryOptions) =>
  Layer.effect(
    KeptDocuments,
    Effect.gen(function* () {
      const scope = yield* Scope.Scope
      const documents = yield* Ref.make<Documents>({ kept: HashMap.empty(), drawings: HashMap.empty(), next: 0 })
      const drawing = yield* Ref.make(HashSet.empty<string>())

      /** A drawing of a document at `path` starts: numbered, and timed, before it reads. */
      const start = (path: string) =>
        Effect.flatMap(Clock.currentTimeMillis, (at) =>
          Ref.modify(documents, (all) => [
            { drawing: all.next, at },
            { ...all, next: all.next + 1, drawings: HashMap.set(all.drawings, all.next, { path, current: true }) },
          ]),
        )
      const finish = (started: { readonly drawing: number }) =>
        Ref.update(documents, (all) => ({ ...all, drawings: HashMap.remove(all.drawings, started.drawing) }))

      /** Memory with `entry` kept under `key`, unless its path was revalidated since its
       * drawing started or a drawing started after it is kept there: either is newer
       * than what it read. Past `entries`, the one kept longest is forgotten. */
      const keeping = (all: Documents, key: string, entry: Kept): Documents => {
        const current = Option.exists(HashMap.get(all.drawings, entry.drawing), (one) => one.current)
        const newer = Option.exists(HashMap.get(all.kept, key), (one) => one.drawing > entry.drawing)
        if (!current || newer) return all
        const added = HashMap.set(all.kept, key, entry)
        if (HashMap.size(added) <= options.entries) return { ...all, kept: added }
        const oldest = HashMap.reduce(added, Option.none<readonly [string, number]>(), (found, one, name) =>
          Option.isSome(found) && found.value[1] <= one.at ? found : Option.some([name, one.at] as const),
        )
        return {
          ...all,
          kept: Option.match(oldest, { onNone: () => added, onSome: ([name]) => HashMap.remove(added, name) }),
        }
      }

      const keep = Effect.fnUntraced(function* (
        key: string,
        started: { readonly drawing: number; readonly at: number },
        response: Response,
        lifetime: Lifetime,
      ) {
        const body = new Uint8Array(yield* Effect.promise(() => response.arrayBuffer()))
        const entry: Kept = { status: response.status, headers: [...response.headers], body, lifetime, ...started }
        yield* Ref.update(documents, (all) => keeping(all, key, entry))
        return responseOf(entry, yield* Clock.currentTimeMillis)
      })

      /** Draws the document and keeps it if it may be kept, and if nothing made what it
       * read old while it drew: the request it was drawn for is served it either way. */
      const drawn = <E, R>(key: string, url: URL, request: Request, draw: Draw<E, R>) =>
        Effect.acquireUseRelease(
          start(url.pathname),
          (started) =>
            Effect.flatMap(draw(request), (response) =>
              Option.match(lifetimeOf(response), {
                onNone: () => Effect.succeed(response),
                onSome: (lifetime) => keep(key, started, response, lifetime),
              }),
            ),
          finish,
        )

      /** Draws it again behind the stale one, once at a time per address, for nobody's request. */
      const redraw = Effect.fnUntraced(function* <E, R>(key: string, url: URL, draw: Draw<E, R>) {
        const first = yield* Ref.modify(drawing, (now) => [!HashSet.has(now, key), HashSet.add(now, key)])
        if (!first) return
        // What the request that found it stale was served with: the application's services.
        const services = yield* Effect.context<R>()
        yield* drawn(key, url, new Request(url, { method: "GET" }), draw).pipe(
          Effect.flatMap((response) => Effect.promise(() => response.body?.cancel() ?? Promise.resolve())),
          Effect.ensuring(Ref.update(drawing, HashSet.remove(key))),
          Effect.catchCause((cause) =>
            Effect.logWarning("A stale document could not be drawn again; it is drawn for its next request.", cause),
          ),
          Effect.provide(services),
          Effect.forkIn(scope),
        )
      })

      return identity<KeptDocumentsShape>({
        serve: <E, R>(request: Request, draw: Draw<E, R>) =>
          Effect.gen(function* () {
            if (request.method !== "GET" && request.method !== "HEAD") return yield* draw(request)
            const url = new URL(request.url)
            const key = keyOf(url)
            const now = yield* Clock.currentTimeMillis
            const found = HashMap.get((yield* Ref.get(documents)).kept, key)
            if (Option.isSome(found)) {
              const age = now - found.value.at
              if (age < found.value.lifetime.fresh) return responseOf(found.value, now)
              if (age < found.value.lifetime.fresh + found.value.lifetime.stale) {
                yield* redraw(key, url, draw)
                return responseOf(found.value, now)
              }
            }
            return request.method === "GET" ? yield* drawn(key, url, request, draw) : yield* draw(request)
          }),
        // The drawings of these paths in flight read before the change: none is kept.
        revalidate: (paths) =>
          Ref.update(documents, (all) => ({
            ...all,
            kept: HashMap.filter(all.kept, (_, key) => !paths.includes(new URL(key, "http://kept").pathname)),
            drawings: HashMap.map(all.drawings, (one) => (paths.includes(one.path) ? { ...one, current: false } : one)),
          })),
      })
    }),
  )
