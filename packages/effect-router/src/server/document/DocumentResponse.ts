import { Boolean as Bool, Cause, Clock, Data, Deferred, Duration, Effect, Exit, Fiber, Option, Result, Scope, Stream } from "effect"
import type { RouteId } from "../../core/Ids"
import type { ResourceState } from "../../core/route/Route"
import type { AnyRouteQuery } from "../../core/query/RouteQuery"
import { entryAt } from "./PayloadTiming"
import type { PreparedEntry } from "./PayloadTiming"
import type { ServerPayload } from "../../core/ServerPayload"
import * as Store from "../../core/store/Store"
import type { LoadError } from "../../core/errors"
import { resourceFailure } from "../../core/router/screen/Failures"
import { escapeAttribute } from "../../renderer/Html"
import { LATE_QUEUE } from "../../screen/Transport"
import { entryOf, failureOf, serializeLate, shipped, SPENT } from "./RenderPayload"
import type { RouteRegion } from "./RenderScreen"
import { unlessInterrupted } from "../Request"
import * as Shell from "./Shell"
import type { DocumentParts } from "./Shell"

export const HTML = { "content-type": "text/html; charset=utf-8" }

type LateScript = (now: number) => string

export const DEFAULT_STREAM_TIMEOUT: Duration.Input = "60 seconds"

/** Why a document may be kept by nobody, whatever the app's headers say: a read it was
 * drawn with said `no-store`, or entries follow it whose responses nobody knows yet. */
export interface Personal {
  readonly routeId: RouteId | null
  readonly reason: "a no-store read" | "late entries"
}

/** A response made whole, or a first screen whose late entries follow it. */
export type Reply = Data.TaggedEnum<{
  Done: { readonly response: Response; readonly personal: Option.Option<Personal> }
  Streamed: {
    readonly personal: Option.Option<Personal>
    readonly status: number
    /** The document up to the end of its body. */
    readonly first: string
    /** Each late entry's scripts, as it is loaded. */
    readonly late: Stream.Stream<string>
    /** The end of the queue, and of the document. */
    readonly last: string
  }
}>
export const Reply = Data.taggedEnum<Reply>()

export const done = (response: Response, personal: Option.Option<Personal> = Option.none()): Reply => Reply.Done({ response, personal })

/** A resource of the first screen that the server loads: a query's entry. */
export interface Pending {
  readonly bindings: ReadonlyArray<{ readonly routeId: RouteId; readonly name: string; readonly query: AnyRouteQuery }>
  readonly key: string
  readonly query: AnyRouteQuery
  /** The original read, or a read through the same mounted branch and its services. */
  readonly read: Effect.Effect<Store.CacheRead, typeof LoadError.Type>
}

interface StreamingDocument {
  readonly routeId: RouteId | null
  readonly document: DocumentParts
  readonly payload: ServerPayload
  readonly pending: ReadonlyArray<Pending>
  readonly regions: ReadonlyArray<RouteRegion>
  readonly store: Store.StoreShape
  readonly timeout: Duration.Input
  readonly nonce: string | undefined
}

/** The first screen now, and each entry still loading after it, in the same response. */
export const streaming = Effect.fnUntraced(function*({
  routeId, document, payload, pending, regions, store, timeout, nonce,
}: StreamingDocument): Effect.fn.Return<Reply, never, Scope.Scope> {
  // Started now, in the request's scope: not when the client reads that far. Each is
  // sent as it ends, in the order they end.
  const requestScope = yield* Scope.Scope
  const loads = yield* Effect.forEach(pending, (one) => {
    const targets = regions.flatMap((region) => {
      const binding = one.bindings.find(({ routeId, name }) => region.routeId === routeId && region.name === name)
      return binding ? [{ ...region, query: binding.query }] : []
    })
    return Effect.forkIn(lateEntry(one, payload.render, payload.identity, store, targets, nonce), requestScope)
  })
  // The stream's deadline, from now: whether or not anyone reads yet. An entry still
  // loading then is left to the client; the load ends with the request's scope, once
  // the document has ended.
  const expired = yield* Deferred.make<void>()
  yield* Effect.forkIn(Effect.andThen(Effect.sleep(timeout), Deferred.succeed(expired, undefined)), requestScope)
  const outlived = Effect.as(
    Effect.andThen(Deferred.await(expired), Effect.logWarning("A streamed query outlived streamTimeout; the client loads it.")),
    Option.none<LateScript>(),
  )
  const late = Stream.fromIterable(loads).pipe(
    Stream.mapEffect((fiber) => Effect.raceFirst(settled(fiber), outlived), { concurrency: "unbounded", unordered: true }),
    Stream.map(Option.toArray),
    Stream.flattenIterable,
    Stream.mapEffect((script) => Effect.map(Clock.currentTimeMillis, script)),
  )
  return Reply.Streamed({
    personal: Option.some({ routeId, reason: "late entries" }),
    status: payload.status, first: document.first, late, last: Shell.endOfStream(document, nonce),
  })
})

/** How one late entry ended, without its interruption: one interrupted on its own is
 * left to the client, as one that failed, and the response goes on with the others.
 * The request's own end still ends them all, with the stream that reads them. */
const settled = (fiber: Fiber.Fiber<Option.Option<LateScript>>) =>
  Effect.map(Fiber.await(fiber), Exit.match({
    onSuccess: (script) => script,
    onFailure: () => Option.none<LateScript>(),
  }))

/**
 * One late entry, loaded through the request's store, as the scripts that hand it to
 * the page's queue: its result encoded with its query's JSON codecs, success or typed
 * error, with the time it may still be used. None for a defect, or a value that does
 * not encode: the client loads it, once the response has ended.
 */
const lateEntry = (
  pending: Pending, render: string, identity: string, store: Store.StoreShape, regions: ReadonlyArray<RouteRegion & { readonly query: AnyRouteQuery }>,
  nonce: string | undefined,
): Effect.Effect<Option.Option<LateScript>> =>
  Effect.gen(function*() {
    const { key, query } = pending
    const read = yield* Effect.exit(pending.read.pipe(Effect.catchTags({
      LoadFailed: (failure) => Effect.fail(failure.error),
      LoadDefect: (defect) => Effect.failCause(defect.cause),
    })))
    // None for what nobody may keep (`no-store`), or a value its codec does not encode.
    // A defect or an interruption is the cause's own, told below.
    type Answer = { readonly entry: PreparedEntry; readonly state: (routeId: RouteId, query: AnyRouteQuery) => Effect.Effect<ResourceState<unknown, unknown>> }
    const result = yield* Exit.match(read, {
      // Shipped when its response lets anybody keep it, whether the request's cache
      // kept it or not: the page's own cache decides what it keeps.
      onSuccess: (answer) => Bool.match(answer.storable, {
        onTrue: () => Effect.map(shipped(key, query, answer), Option.map(({ entry, data }): Answer => ({
          entry, state: () => Effect.succeed({ _tag: "Ready", value: data }),
        }))),
        onFalse: () => Effect.succeedNone,
      }),
      onFailure: (cause) => Option.match(Result.getSuccess(Cause.findError(cause)), {
        onSome: (error) => Effect.map(failureOf(query, error), Option.map((result): Answer => ({
          entry: entryOf(key, query, SPENT, result, []),
          state: (routeId, reader) => Effect.map(resourceFailure(error, routeId, reader.source.definition), (error) => ({ _tag: "Failed", error })),
        }))),
        onNone: () => Effect.failCause(cause),
      }),
    })
    return yield* Option.match(result, {
      onNone: () => Effect.succeedNone,
      onSome: ({ entry, state }) => Effect.gen(function*() {
        const attr = Shell.nonceAttribute(nonce)
        const patches = yield* Effect.forEach(regions, (region) =>
          Effect.flatMap(state(region.routeId, region.query), (value) => Effect.map(region.html(value), (html) =>
            `<template data-router-patch="${escapeAttribute(region.id)}" data-router-render="${escapeAttribute(render)}" data-router-state="${value._tag}">${html}</template>` +
            `<script${attr}>self.${LATE_QUEUE}.patch(document.currentScript.previousElementSibling)</script>`)).pipe(
            Effect.catchCause(unlessInterrupted((cause) =>
              Effect.as(Effect.logWarning("A streamed region could not be drawn; the client draws it.", cause), ""))),
          ))
        const html = patches.join("")
        return Option.some((now: number) => {
          const late = { render, identity, entry: entryAt(entry, now) }
          return html + `<script type="application/json" data-router-late${attr}>${serializeLate(late)}</script>` +
            `<script${attr}>self.${LATE_QUEUE}.take(document.currentScript)</script>`
        })
      }),
    })
  }).pipe(
    Store.provide(store),
    Effect.catchCause(unlessInterrupted((cause) =>
      Effect.as(Effect.logWarning("A streamed query could not be shipped.", cause), Option.none<LateScript>()))),
  )

export const complete = (parts: DocumentParts, status: number, personal: Option.Option<Personal>) =>
  done(new Response(parts.first + parts.last, { status, headers: HTML }), personal)
