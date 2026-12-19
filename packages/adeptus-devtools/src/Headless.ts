/**
 * The headless sender: a journal for Node producers, such as a server render or a
 * Vitest run, that sends their events to the dev server's bridge, where the pop-out
 * shows them as a run.
 */

import { Array as Arr, Boolean as Bool, Effect, Layer, Option, Schema } from "effect"
import { uuidV4Unsafe } from "effect/crypto/SecureRandom"
import { constVoid } from "effect/Function"
import * as Transport from "./Transport"
import { Journal } from "@adeptus/core"
import { makeMetadata, withoutActionFields } from "./Metadata"
import { batchSize, RunBatch } from "./RunProtocol"
import { BRIDGE_PATHS } from "./BridgeProtocol"

/**
 * Where a headless producer sends its run, under which name, and how often.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface HeadlessOptions {
  /** Vite origin, or the full URL of a custom DevTools base path. */
  readonly url: string
  /** The bearer token the bridge was given with `devtoolsBridge({ headless: { token } })`. */
  readonly token: string
  /** Use a different name per concurrent producer. */
  readonly runId: string
  /** The ambient SSR journal is local to its request. Mark its origin for display. */
  readonly origin?: "server" | "client"
  /** How often pending events are sent, 250 ms by default and never under 25 ms. */
  readonly intervalMillis?: number
  /** Called with each delivery that failed, and how many events it dropped. */
  readonly onError?: (error: DeliveryError) => void
}

/**
 * A batch of events the bridge did not take: the request failed or was answered with
 * another status than 202. `dropped` counts the events lost with it.
 *
 * @since 0.1.0
 * @category Errors
 */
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

/**
 * The address of the pop-out page that shows the run `runId` on the bridge at `url`.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const popoutUrl = (options: Pick<HeadlessOptions, "url" | "runId">) => {
  const url = new URL("popout", base(options.url))
  url.searchParams.set("run", options.runId)
  return url.href
}

const encode = Schema.encodeSync(Schema.toCodecJson(RunBatch))

/** A bounded, best-effort sink per layer. No fetch, encoding or waiting in record().
 * The periodic fiber finishes its current delivery before the final drain.
 *
 * Provides a `RouterJournal` that queues each event, without its action fields, and
 * sends the queue every `intervalMillis` to the bridge's `runs` endpoint, with a final
 * drain when the scope closes. It keeps up to 512 pending events and counts the ones
 * it drops. It also provides `Transport.layer`.
 *
 * @since 0.1.0
 * @category DevTools
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import * as Headless from "@adeptus/devtools/headless"
 * import { App, Page } from "@adeptus/core/web"
 * import { Testing } from "@adeptus/core/testing"
 *
 * const home = Page.define({ path: "/", view: (_, { el }) => el("h1", {}, "Weather") })
 * const app = App.define({ pages: [home] })
 * const program = Effect.scoped(Effect.asVoid(Testing.router(app)))
 *
 * const options = {
 *   url: "http://localhost:5173",
 *   token: process.env.ROUTER_DEVTOOLS_TOKEN ?? "",
 *   runId: "weather-ssr",
 *   origin: "server" as const,
 * }
 * console.log(Headless.popoutUrl(options))
 * await Effect.runPromise(program.pipe(Effect.provide(Headless.layer(options))))
 * ```
 */
export const layer = (options: HeadlessOptions): Layer.Layer<never> =>
  Layer.effect(
    Journal.RouterJournal,
    Effect.gen(function* () {
      const writer = uuidV4Unsafe()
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
          if (pending.length > batchSize) {
            pending.shift()
            dropped++
          }
        },
      }
    }),
  ).pipe(Layer.merge(Transport.layer))
