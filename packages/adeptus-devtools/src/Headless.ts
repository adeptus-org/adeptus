import { Array as Arr, Boolean as Bool, Effect, Layer, Option, Schema } from "effect"
import { constVoid } from "effect/Function"
import * as Transport from "./Transport"
import { Journal } from "@adeptus/core"
import { makeMetadata, withoutActionFields } from "./Metadata"
import { batchSize, RunBatch } from "./RunProtocol"
import { BRIDGE_PATHS } from "./BridgeProtocol"

export interface HeadlessOptions {
  /** Vite origin, or the full URL of a custom DevTools base path. */
  readonly url: string
  readonly token: string
  /** Use a different name per concurrent producer. */
  readonly runId: string
  /** The ambient SSR journal is local to its request. Mark its origin for display. */
  readonly origin?: "server" | "client"
  readonly intervalMillis?: number
  readonly onError?: (error: DeliveryError) => void
}

export class DeliveryError extends Schema.TaggedError<DeliveryError>()("DevtoolsDeliveryError", {
  message: Schema.String,
  dropped: Schema.Int,
}) {}

const base = (url: string) => {
  const endpoint = new URL(url)
  endpoint.pathname = endpoint.pathname.replace(/\/?$/, "/")
  return Bool.match(endpoint.pathname === "/", {
    onTrue: () => new URL(`${BRIDGE_PATHS.devtools}/`, endpoint),
    onFalse: () => endpoint,
  })
}

export const popoutUrl = (options: Pick<HeadlessOptions, "url" | "runId">) => {
  const url = new URL("popout", base(options.url))
  url.searchParams.set("run", options.runId)
  return url.href
}

const encode = Schema.encodeSync(Schema.toCodecJson(RunBatch))

/** A bounded, best-effort sink per layer. No fetch, encoding or waiting in record().
 * The periodic fiber finishes its current delivery before the final drain. */
export const layer = (options: HeadlessOptions): Layer.Layer<never> =>
  Layer.effect(
    Journal.RouterJournal,
    Effect.gen(function* () {
      const writer = crypto.randomUUID()
      const metadata = makeMetadata()
      const pending: Array<Journal.RouterEvent> = []
      let dropped = 0
      const flush = Effect.suspend(() =>
        Arr.match(pending.splice(0), {
          onEmpty: () => Effect.void,
          onNonEmpty: (batch) => {
            const skipped = dropped
            dropped = 0
            return Effect.tryPromise({
              try: async () => {
                const events = Arr.map(batch, (event) =>
                  metadata({
                    ...event,
                    ...(options.origin !== undefined && event.origin === undefined && { origin: options.origin }),
                  }),
                )
                const body = encode({ runId: options.runId, writer, dropped: skipped, events })
                const response = await fetch(new URL("runs", base(options.url)), {
                  method: "POST",
                  redirect: "error",
                  signal: AbortSignal.timeout(2000),
                  headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json" },
                  body: JSON.stringify(body),
                })
                await response.body?.cancel()
                return response.status
              },
              catch: () =>
                new DeliveryError({ message: "Could not send headless trace", dropped: batch.length + skipped }),
            }).pipe(
              Effect.filterOrFail(
                (status) => status === 202,
                (status) =>
                  new DeliveryError({
                    message: `Headless trace rejected (HTTP ${status})`,
                    dropped: batch.length + skipped,
                  }),
              ),
              Effect.catch((error) =>
                Effect.sync(() => {
                  dropped += error.dropped
                  Option.liftThrowable(options.onError ?? constVoid)(error)
                }),
              ),
              Effect.asVoid,
              Effect.uninterruptible,
            )
          },
        }),
      )
      yield* Effect.addFinalizer(() => flush)
      yield* Effect.forkScoped(
        Effect.forever(Effect.andThen(Effect.sleep(Math.max(25, options.intervalMillis ?? 250)), flush)),
      )
      return {
        enabled: true,
        record: (event: Journal.RouterEvent) => {
          pending.push(withoutActionFields(event))
          Bool.match(pending.length > batchSize, {
            onTrue: () => {
              pending.shift()
              dropped++
            },
            onFalse: constVoid,
          })
        },
      }
    }),
  ).pipe(Layer.merge(Transport.layer))
