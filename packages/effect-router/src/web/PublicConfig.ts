import { Effect, Layer, Option, Schema } from "effect"
import type { Context } from "effect"
import { ServerPayload } from "../core/ServerPayload"
import { InvalidPublicConfig, Service } from "../screen/PublicConfig"
import type { ConfigInput, ConfigSchema, ConfigServiceClass, EncodedPublicConfig } from "../screen/PublicConfig"
import { PAYLOAD_ID } from "../screen/Transport"

export { InvalidPublicConfig, Service }
export type { ConfigInput, ConfigSchema, ConfigServiceClass, EncodedPublicConfig }

export interface ReadDocumentOptions {
  /** Document to read from; defaults to `globalThis.document`. */
  readonly document?: Document
  /** Script element id holding the SSR payload; defaults to `PAYLOAD_ID`. */
  readonly payloadId?: string
}

/** Reads and decodes a `PublicConfig.Service` from the document's SSR payload script. */
export const read = <Self, Id extends string, S extends ConfigSchema>(
  service: ConfigServiceClass<Self, Id, S>,
  options?: ReadDocumentOptions,
): Effect.Effect<Schema.Schema.Type<S>, InvalidPublicConfig> =>
  Effect.suspend(() => {
    const doc = options?.document ?? (typeof globalThis.document === "undefined" ? undefined : globalThis.document)
    const id = options?.payloadId ?? PAYLOAD_ID
    const text = doc?.getElementById(id)?.textContent
    const decoded = Option.flatMap(Option.fromNullishOr(text), Schema.decodeUnknownOption(Schema.fromJsonString(ServerPayload)))
    return Option.match(decoded, {
      onNone: () => Effect.fail(new InvalidPublicConfig({ key: service.key, reason: "Missing" })),
      onSome: (payload) => service.fromPayload(payload),
    })
  })

/** Builds a `Layer` that provides a `PublicConfig.Service` decoded from the SSR payload in the document. */
export const fromDocument = <Self, Id extends string, S extends ConfigSchema>(
  service: ConfigServiceClass<Self, Id, S>,
  options?: ReadDocumentOptions,
): Layer.Layer<Self, InvalidPublicConfig> =>
  Layer.effect(service as Context.Service<Self, Schema.Schema.Type<S>>, read(service, options))

export const PublicConfig = {
  Service,
  InvalidPublicConfig,
  read,
  fromDocument,
}
