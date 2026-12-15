import {
  Array as Arr,
  Clock,
  Effect,
  Match,
  Number as Num,
  Option,
  Predicate,
  Queue,
  Result,
  Schema,
  Stream,
} from "effect"
import { DocumentPayload } from "../screen/DocumentPayload"
import { LateEntry, type ServerPayload } from "../core/ServerPayload"
import type { ReceivedLate } from "../core/ServerPayload"
import { LATE_QUEUE, PAYLOAD_ID } from "../screen/Transport"

/** A late entry's text, and when it arrived (`performance.now()`). */
const Arrived = /*#__PURE__*/ Schema.Struct({ text: Schema.String, at: Schema.Number })
type Arrived = typeof Arrived.Type

/** The queue a streamed page's first script made (`lateQueueScript`): the late
 * entries as they arrived, whether the response has ended, and who listens. The
 * script's own object on `window`, which it goes on writing: checked as it is, with
 * `Schema.is`, never decoded into a copy. */
const LateQueue = /*#__PURE__*/ Schema.Struct({
  items: /*#__PURE__*/ Schema.mutable(/*#__PURE__*/ Schema.Array(Arrived)),
  ended: Schema.Boolean,
  listeners: /*#__PURE__*/ Schema.mutable(
    /*#__PURE__*/ Schema.Array(
      /*#__PURE__*/ Schema.declare((u): u is (arrived: Arrived | null) => void => Predicate.isFunction(u)),
    ),
  ),
})
const isLateQueue = /*#__PURE__*/ Schema.is(LateQueue)

/** When the page received what it shipped, if it said: a field only when it did. */
const receivedAtOf = (receivedAt: Option.Option<number>): { readonly receivedAt?: number } =>
  Option.match(receivedAt, { onNone: () => ({}), onSome: (at) => ({ receivedAt: at }) })

/** The queue of the document's own window, if a streamed page left one there. */
const lateQueueIn = (document: Document): Option.Option<typeof LateQueue.Type> =>
  Option.fromNullishOr(document.defaultView).pipe(
    Option.map((window): unknown => Reflect.get(window, LATE_QUEUE)),
    Option.filter(isLateQueue),
  )

/**
 * The late entries of a streamed page: what its queue holds already, then each as it
 * arrives, until the response has ended (or was cut: the document's end says so). One
 * that does not decode is left out. Without a queue, none.
 */
const lateEntriesIn = (document: Document): Stream.Stream<ReceivedLate> =>
  Stream.callback<Arrived>((queue) =>
    Option.match(lateQueueIn(document), {
      onNone: () => Effect.sync(() => Queue.endUnsafe(queue)),
      onSome: (late) =>
        Effect.gen(function* () {
          // The queue's script calls it with each entry as it arrives, and with null at the end.
          const listener = (arrived: Arrived | null) =>
            void Option.match(Option.fromNullishOr(arrived), {
              onNone: () => Queue.endUnsafe(queue),
              onSome: (arrived) => Queue.offerUnsafe(queue, arrived),
            })
          yield* Effect.acquireRelease(
            Effect.sync(() => late.listeners.push(listener)),
            () => Effect.sync(() => late.listeners.splice(late.listeners.indexOf(listener), 1)),
          )
          for (const text of late.items) Queue.offerUnsafe(queue, text)
          // Ended before anyone listened: said now.
          if (late.ended) Queue.endUnsafe(queue)
        }),
    }),
  ).pipe(
    Stream.flatMap(({ text, at }) =>
      Option.match(Schema.decodeUnknownOption(Schema.fromJsonString(LateEntry))(text), {
        onNone: () => Stream.empty,
        onSome: (entry) =>
          Stream.fromEffect(
            Effect.map(arrivedAt(document, Option.some(at)), (receivedAt) => ({
              ...entry,
              ...receivedAtOf(receivedAt),
            })),
          ),
      }),
    ),
  )

/**
 * When something arrived, by the router's clock, from when it arrived on the page's
 * own monotonic clock (`performance.now()`): the time passed since is the page's
 * alone to measure, so no clock of the server's comes into it. None without one.
 */
const arrivedAt = (document: Document, at: Option.Option<number>): Effect.Effect<Option.Option<number>> =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    Option.flatMap(Option.fromNullishOr(document.defaultView?.performance), (performance) =>
      Option.map(at, (at) => now - Math.max(0, performance.now() - at)),
    ),
  )

/** Arrival on the page's monotonic clock, including time before hydration. */
const responseStarted = (document: Document): Option.Option<number> =>
  Option.fromNullishOr(document.defaultView?.performance).pipe(
    Option.flatMap((performance) => Arr.head(performance.getEntriesByType?.("navigation") ?? [])),
    Option.filter(Predicate.hasProperty("responseStart")),
    Option.map((entry) => entry.responseStart),
    Option.filter(Predicate.isNumber),
  )

/** A cache hit may precede responseStart by the document's entire residence
 * time. Both timestamps include the wait to hydrate, so never add them. */
const earliest = /*#__PURE__*/ Option.makeReducer(Num.ReducerMin)
const lifetimeStart = (document: Document, payload: DocumentPayload) =>
  Effect.map(arrivedAt(document, responseStarted(document)), (arrival) =>
    earliest.combine(arrival, Option.fromUndefinedOr(payload.sentAt)),
  )

/** The script a server's render left its payload in, if the app says there was one:
 * `true` is the default id. */
export const payloadId: (hydrate: boolean | string | undefined) => Option.Option<string> = /*#__PURE__*/ Match.type<
  boolean | string | undefined
>().pipe(
  /*#__PURE__*/ Match.when(true, () => Option.some(PAYLOAD_ID)),
  /*#__PURE__*/ Match.when(Match.string, (id) => Option.some(id)),
  /*#__PURE__*/ Match.orElse(() => Option.none()),
)

/** What a server's render left in the document: its payload, if it is of this address,
 * or why the one there did not decode. */
type Found = Result.Result<Option.Option<DocumentPayload>, string>

const payloadIn = (document: Document, address: URL, id: string): Found =>
  Option.match(Option.fromNullishOr(document.getElementById(id)?.textContent), {
    onNone: () => Result.succeed(Option.none()),
    onSome: (raw) =>
      Result.match(Schema.decodeUnknownResult(Schema.fromJsonString(DocumentPayload))(raw), {
        onSuccess: (payload) =>
          Result.succeed(
            Option.liftPredicate(
              payload,
              (payload) => payload.href.split("#")[0] === address.pathname + address.search,
            ),
          ),
        onFailure: (issue) => Result.fail(issue.message),
      }),
  })

/** The payload while the document is still parsed: one that does not decode may be cut short yet. */
const soFar = (found: Found): Option.Option<DocumentPayload> => Result.getOrElse(found, () => Option.none())

/** The payload once the document is parsed: one that does not decode is said through
 * the app's Logger, and left out. */
const settled = (id: string, found: Found): Effect.Effect<Option.Option<DocumentPayload>> =>
  Result.match(found, {
    onSuccess: Effect.succeed,
    onFailure: (issue) =>
      Effect.as(Effect.logWarning(`[router] Ignored invalid SSR payload in #${id}:`, issue), Option.none()),
  })

/** An async client bundle can run before the parser has finished the payload's text node. */
export const initialPayload = (document: Document, address: () => URL, id: string, root: string | HTMLElement) =>
  Effect.callback<Option.Option<DocumentPayload>>((resume) => {
    const available = () => payloadIn(document, address(), id)
    const first = available()
    const hasRoot = () => typeof root !== "string" || document.querySelector(root) !== null
    if (document.readyState !== "loading") {
      resume(settled(id, first))
      return
    }
    if (Option.isSome(soFar(first)) && hasRoot()) {
      resume(Effect.succeed(soFar(first)))
      return
    }
    const Observer = document.defaultView?.MutationObserver
    const observer =
      Observer &&
      new Observer(() => {
        const next = soFar(available())
        if (Option.isSome(next) && hasRoot()) finish(Effect.succeed(next))
      })
    const done = () => finish(settled(id, available()))
    const cleanup = () => {
      observer?.disconnect()
      document.removeEventListener("DOMContentLoaded", done)
    }
    const finish = (payload: Effect.Effect<Option.Option<DocumentPayload>>) => {
      cleanup()
      resume(payload)
    }
    observer?.observe(document, { subtree: true, childList: true, characterData: true })
    document.addEventListener("DOMContentLoaded", done, { once: true })
    return Effect.sync(cleanup)
  })

/** The renders of each document whose one-shot answers a router has taken. */
const takenRenders = new WeakMap<Document, Set<string>>()

/** Only the first router of this session and render can consume a one-shot
 * answer. Claim before subscribing, even if all resources are still pending. */
const claimRender = (document: Document, payload: ServerPayload, identity: string) => {
  if (
    payload.identity !== identity ||
    (!payload.initialData?.some((datum) => !datum.storable) && !payload.pending.length)
  )
    return false
  const taken = takenRenders.get(document) ?? new Set<string>()
  if (taken.has(payload.render)) return false
  takenRenders.set(document, taken)
  taken.add(payload.render)
  return true
}

/** What the router is handed of a server's render: the entries it shipped go in the
 * store before the first screen is decided, and its one-shot answers, if this router
 * took them, answer that screen. Nothing, with no payload. */
export const hydration = (document: Document, payload: Option.Option<DocumentPayload>, identity: string) =>
  Option.match(payload, {
    onNone: () => Effect.succeed({}),
    onSome: (shipped) =>
      Effect.map(lifetimeStart(document, shipped), (receivedAt) => {
        const { entries, identity: rendered, pending, render } = shipped
        const claimed = claimRender(document, shipped, identity)
        const initialData = (shipped.initialData ?? []).filter((datum) => claimed || datum.storable)
        // A second mount must not wait until EOF for an answer already consumed.
        const late = lateEntriesIn(document).pipe(
          Stream.map((item): ReceivedLate =>
            !claimed && item.entry.result._tag === "Once"
              ? { ...item, entry: { ...item.entry, result: { _tag: "Omitted", reason: "no-store" } } }
              : item,
          ),
        )
        return {
          hydrate: {
            identity: rendered,
            entries,
            render,
            pending,
            ...receivedAtOf(receivedAt),
            late,
            ...Arr.match(initialData, { onEmpty: () => ({}), onNonEmpty: (initialData) => ({ initialData }) }),
            ...(shipped.action !== undefined && { action: shipped.action }),
          },
        }
      }),
  })
