import { Clock, Data, Deferred, Duration, Effect, Exit, Fiber, Option, Scope, Stream } from "effect"
import type { RouteId } from "../../core/Ids"
import type { DocumentParts } from "./Shell"

export const HTML = { "content-type": "text/html; charset=utf-8" }

/** Compute the remaining freshness at emission, even under backpressure. */
type Chunk = (now: number) => string

export const DEFAULT_STREAM_TIMEOUT: Duration.Input = "60 seconds"

/** How long a document waits for its first screen before it answers 504. */
export const DEFAULT_FIRST_SCREEN_TIMEOUT: Duration.Input = "30 seconds"

/** Why a document may be kept by nobody, whatever the app's headers say: a read it was
 * drawn with said `no-store`, entries follow it whose responses nobody knows yet, it
 * answers a form posted to it, or a view threw, which the next request may not see. */
export interface Personal {
  readonly routeId: RouteId | null
  readonly reason: "a no-store read" | "late entries" | "a posted form" | "a view that threw"
}

/** A response made whole, or a first screen whose late entries follow it. */
export type Reply = Data.TaggedEnum<{
  Done: { readonly response: Response; readonly personal: Option.Option<Personal> }
  Streamed: {
    readonly personal: Option.Option<Personal>
    readonly status: number
    /** The document up to the end of its body. */
    readonly first: string
    /** Each chunk as its work finishes. */
    readonly late: Stream.Stream<string>
    /** The end of the document. */
    readonly last: string
  }
}>
export const Reply = /*#__PURE__*/ Data.taggedEnum<Reply>()

export const done = (response: Response, personal: Option.Option<Personal> = Option.none()): Reply =>
  Reply.Done({ response, personal })

interface StreamingDocument<E> {
  readonly routeId: RouteId | null
  readonly document: DocumentParts
  readonly status: number
  readonly chunks: ReadonlyArray<Effect.Effect<Chunk, E>>
  readonly timeout: Duration.Input
}

/** The first screen now, and each entry still loading after it, in the same response. */
export const streaming = /*#__PURE__*/ Effect.fnUntraced(function* <E>({
  routeId,
  document,
  status,
  chunks,
  timeout,
}: StreamingDocument<E>): Effect.fn.Return<Reply, never, Scope.Scope> {
  // Started now, in the request's scope: not when the client reads that far. Each is
  // sent as it ends, in the order they end.
  const requestScope = yield* Scope.Scope
  const loads = yield* Effect.forEach(chunks, (chunk) => Effect.forkIn(chunk, requestScope))
  // The stream's deadline, from now: whether or not anyone reads yet. An entry still
  // loading then is left to the client; the load ends with the request's scope, once
  // the document has ended.
  const expired = yield* Deferred.make<void>()
  yield* Effect.forkIn(Effect.andThen(Effect.sleep(timeout), Deferred.succeed(expired, undefined)), requestScope)
  const outlived = Effect.as(
    Effect.andThen(
      Deferred.await(expired),
      Effect.logWarning("A streamed query outlived streamTimeout; the client loads it."),
    ),
    Option.none<Chunk>(),
  )
  const late = Stream.fromIterable(loads).pipe(
    Stream.mapEffect((fiber) => Effect.raceFirst(settled(fiber), outlived), {
      concurrency: "unbounded",
      unordered: true,
    }),
    Stream.map(Option.toArray),
    Stream.flattenIterable,
    Stream.mapEffect((chunk) => Effect.map(Clock.currentTimeMillis, chunk)),
  )
  return Reply.Streamed({
    personal: Option.some({ routeId, reason: "late entries" }),
    status,
    first: document.first,
    late,
    last: document.last,
  })
})

/** How one late entry ended, without its interruption: one interrupted on its own is
 * left to the client, as one that failed, and the response goes on with the others.
 * The request's own end still ends them all, with the stream that reads them. */
const settled = <E>(fiber: Fiber.Fiber<Chunk, E>) => Effect.map(Fiber.await(fiber), Exit.getSuccess)

export const complete = (parts: DocumentParts, status: number, personal: Option.Option<Personal>) =>
  done(new Response(parts.first + parts.last, { status, headers: HTML }), personal)
