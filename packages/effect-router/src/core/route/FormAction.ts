import { Effect, Schema } from "effect"
import { InvalidDeclaration } from "../errors"
import { holdsRedacted } from "../redacted"
import { contractOf } from "./Route"
import type { ActionFields, FormContract } from "./Route"

export const actionMediaType = "application/vnd.effect-router.action+json"

/** A transport or HTTP error, separate from the domain error declared by the form. */
export class FormRequestError extends Schema.TaggedError<FormRequestError>()("FormRequestError", {
  status: Schema.Number,
  message: Schema.String,
}) {}

type Codec = Schema.Codec<unknown, unknown, never, never>
export interface Definition<I extends Schema.Codec<unknown, ActionFields>, A extends Codec, E extends Codec> {
  readonly [contractOf]: FormContract
  readonly input: I
  readonly success: A
  readonly error: E
  readonly run: (at: { readonly url: URL; readonly intent: string; readonly formData: FormData }) =>
    Effect.Effect<A["Type"], E["Type"] | FormRequestError>
}

const replyBody = Schema.fromJsonString(Schema.Union([
  Schema.TaggedStruct("Success", { value: Schema.Unknown }),
  Schema.TaggedStruct("Failure", { value: Schema.Unknown }),
]))

/** The browser and the server share codecs. Only the server binds the operation that writes. */
export const define = <I extends Schema.Codec<unknown, ActionFields>, A extends Codec, E extends Codec>(
  options: { readonly input: I; readonly success: A; readonly error: E },
): Definition<I, A, E> => {
  const spec = Object.freeze({ input: options.input, success: options.success, error: options.error })
  if (holdsRedacted(spec.success) || holdsRedacted(spec.error)) throw new InvalidDeclaration({ api: "FormAction.define", reason: "redacted-schema", subject: "su success o su error" })
  const form: Definition<I, A, E> = {
    ...spec,
    [contractOf]: spec,
    run: Effect.fn("FormAction.submit")(function*({ url, intent, formData }) {
      const packet = yield* Effect.tryPromise({
        try: async (signal) => {
          const body = new FormData()
          for (const [key, value] of formData) body.append(key, value)
          body.set("intent", intent)
          const response = await fetch(url, {
            method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error",
            headers: { accept: actionMediaType }, body, signal,
          })
          if (response.headers.get("content-type")?.split(";")[0] !== actionMediaType) {
            await response.body?.cancel()
            return { response, text: null }
          }
          // Keep the fetch signal alive through the body, including a slow response.
          return { response, text: await response.text() }
        },
        catch: () => new FormRequestError({ status: 0, message: "Could not confirm the form submission." }),
      })
      const invalid = () => new FormRequestError({ status: packet.response.status, message: "The server could not complete the form submission." })
      if (packet.text === null) return yield* invalid()
      const reply = yield* Schema.decodeUnknownEffect(replyBody)(packet.text).pipe(Effect.mapError(invalid))
      if (reply._tag === "Failure") {
        const error = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(spec.error))(reply.value).pipe(Effect.mapError(invalid))
        return yield* Effect.fail(error)
      }
      if (!packet.response.ok) return yield* invalid()
      return yield* Schema.decodeUnknownEffect(Schema.toCodecJson(spec.success))(reply.value).pipe(Effect.mapError(invalid))
    }),
  }
  return Object.freeze(form)
}

export const FormAction = { define }
