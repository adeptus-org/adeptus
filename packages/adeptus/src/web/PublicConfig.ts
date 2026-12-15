import { Effect, Layer, Option, Schema } from "effect"
import { ServerPayload } from "../core/ServerPayload"
import { InvalidPublicConfig, Service } from "../screen/PublicConfig"
import type { ConfigInput, ConfigSchema, ConfigServiceClass, EncodedPublicConfig } from "../screen/PublicConfig"
import { PAYLOAD_ID } from "../screen/Transport"

export { InvalidPublicConfig, Service }
export type { ConfigInput, ConfigSchema, ConfigServiceClass, EncodedPublicConfig }

/** Where `PublicConfig.read` and `PublicConfig.fromDocument` look for the server's payload.
 *
 * @since 0.1.0
 * @category Data
 */
export interface ReadDocumentOptions {
  /** Document to read from; defaults to `globalThis.document`. */
  readonly document?: Document
  /** Script element id holding the SSR payload; defaults to `PAYLOAD_ID`. */
  readonly payloadId?: string
}

/** Reads and decodes a `PublicConfig.Service` from the document's SSR payload script.
 *
 * Fails with `InvalidPublicConfig` (`Missing`) when the document, its payload or the
 * config's entry is not there, and (`DecodeFailed`) when the entry does not decode.
 *
 * @since 0.1.0
 * @category Data
 */
export const read = <Self, Id extends string, S extends ConfigSchema>(
  service: ConfigServiceClass<Self, Id, S>,
  options?: ReadDocumentOptions,
): Effect.Effect<S["Type"], InvalidPublicConfig> =>
  Effect.suspend(() => {
    const doc = options?.document ?? (typeof globalThis.document === "undefined" ? undefined : globalThis.document)
    const id = options?.payloadId ?? PAYLOAD_ID
    const text = doc?.getElementById(id)?.textContent
    const decoded = Option.flatMap(
      Option.fromNullishOr(text),
      Schema.decodeUnknownOption(Schema.fromJsonString(ServerPayload)),
    )
    return Option.match(decoded, {
      onNone: () => Effect.fail(new InvalidPublicConfig({ key: service.key, reason: "Missing" })),
      onSome: (payload) => service.fromPayload(payload),
    })
  })

/** Builds a `Layer` that provides a `PublicConfig.Service` decoded from the SSR payload in the document.
 *
 * @since 0.1.0
 * @category Data
 */
export const fromDocument = <Self, Id extends string, S extends ConfigSchema>(
  service: ConfigServiceClass<Self, Id, S>,
  options?: ReadDocumentOptions,
): Layer.Layer<Self, InvalidPublicConfig> => Layer.effect(service, read(service, options))

/** Typed configuration the server ships to the browser in its payload: one `Schema`
 * declares the service (`Service`), the server encodes its value, and the browser
 * reads it from the document (`read`, `fromDocument`).
 *
 * @since 0.1.0
 * @category Data
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { PublicConfig } from "@adeptus/core/web"
 *
 * export class AppConfig extends PublicConfig.Service<AppConfig>()("app/Config", Schema.Struct({
 *   apiOrigin: Schema.String,
 * })) {}
 *
 * // On the server: `ServerRouter.handler({ config: AppConfig.encode({ apiOrigin }) })`.
 * export const AppConfigLive = PublicConfig.fromDocument(AppConfig)
 * export const apiOrigin = Effect.gen(function* () {
 *   const config = yield* AppConfig
 *   return config.apiOrigin
 * })
 * ```
 */
export const PublicConfig = {
  Service,
  InvalidPublicConfig,
  read,
  fromDocument,
}
