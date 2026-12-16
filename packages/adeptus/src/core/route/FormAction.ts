import { Context, Effect, Option, Predicate, Schema, SchemaTransformation } from "effect"
import { constVoid } from "effect/Function"
import { InvalidDeclaration } from "../errors"
import { header, ReceiveTiming, timingFrom } from "../journal/ActionTiming"
import { checkErrorStatus } from "../ErrorStatus"
import type { ResultContract } from "../ResultContract"
import { holdsRedacted } from "../redacted"
import { contractOf } from "./Route"
import type { ActionFields, BuiltAction, FormContract } from "./Route"

export const actionMediaType = "application/vnd.adeptus.action+json"

/** A form may only lead to a document on its own origin. Check the server's
 * destination again in the browser before letting it reach the history. */
export const formDestination = (href: string, from: URL): Option.Option<URL> =>
  Option.liftPredicate(href, Predicate.isString).pipe(
    Option.flatMapNullishOr((value) => URL.parse(value, from)),
    Option.filter((to) => to.origin === from.origin && to.protocol === from.protocol && !to.username && !to.password),
  )

/** The destination belongs to this submission. The action still returns its
 * decoded success to the caller and its invalidation callback. */
export const ReceiveRedirect = /*#__PURE__*/ Context.Reference<(to: URL) => void>("adeptus/ReceiveFormRedirect", {
  defaultValue: () => constVoid,
})

/** A transport or HTTP error, separate from the domain error declared by the form.
 * `status` is 0 when no response came; `cause` says what went wrong underneath.
 *
 * @since 0.1.0
 * @category Forms
 */
export class FormRequestError
  extends /*#__PURE__*/ Schema.TaggedError<FormRequestError>()("FormRequestError", {
    status: Schema.Number,
    message: Schema.String,
    cause: /*#__PURE__*/ Schema.Defect(),
  }) {}

/**
 * The `fetch` a form posts with: the global one unless a Layer says otherwise (a
 * test's, or one that adds a header for every submission). Read when the form is sent.
 */
export const FormFetch = /*#__PURE__*/ Context.Reference<(input: URL, init: RequestInit) => Promise<Response>>(
  "adeptus/FormAction/Fetch",
  { defaultValue: () => (input, init) => fetch(input, init) },
)

const acceptLocation = (headers: Headers, from: URL, invalid: (cause: unknown) => FormRequestError) =>
  Option.match(Option.fromNullOr(headers.get("location")), {
    onNone: () => Effect.void,
    onSome: (href) =>
      Effect.gen(function* () {
        const to = yield* Effect.fromOption(formDestination(href, from), () =>
          invalid("The redirect " + href + " leaves this origin."),
        )
        const receive = yield* ReceiveRedirect
        receive(to)
      }),
  })

type Codec = Schema.Codec<unknown, unknown, never, never>
export interface Definition<
  I extends Schema.Codec<unknown, ActionFields>,
  A extends Codec,
  E extends Codec,
> extends ResultContract<A, E> {
  readonly [contractOf]: FormContract
  readonly input: I
  readonly run: (at: {
    readonly url: URL
    readonly intent: string
    readonly formData: FormData
  }) => Effect.Effect<A["Type"], E["Type"] | FormRequestError>
}

/** The page keeps the same form definitions for its browser actions and server bindings. */
export type Definitions = Readonly<Record<string, Definition<Schema.Codec<unknown, ActionFields>, Codec, Codec>>>
export const pageForms = Symbol("adeptus/PageForms")
export interface WithForms<F extends Definitions> {
  readonly [pageForms]: F
}
export type ClientActions<F extends Definitions> = {
  readonly [K in keyof F]: BuiltAction<
    unknown,
    unknown,
    unknown,
    F[K]["success"]["Type"],
    F[K]["error"]["Type"] | FormRequestError,
    never
  >
}

const replyBody = /*#__PURE__*/ Schema.fromJsonString(
  /*#__PURE__*/ Schema.Union([
    /*#__PURE__*/ Schema.TaggedStruct("Success", { value: Schema.Unknown }),
    /*#__PURE__*/ Schema.TaggedStruct("Failure", { value: Schema.Unknown }),
  ]),
)

/**
 * A form's contract, shared by the browser and the server: the `input` its fields
 * decode to, and the `success` and `error` it answers with. Only the server binds the
 * operation that writes (`ServerActions.bind`); the browser posts the form and decodes
 * the answer. A refused submission answers with the `httpApiStatus` annotation of its
 * `error` (400 to 599), or 422 without one. Throws `InvalidDeclaration` when the
 * success or error codec holds a `Redacted` value, or the error a status outside 400 to 599.
 *
 * @example
 * ```ts
 * import { FormAction } from "@adeptus/core"
 * import { Schema } from "effect"
 *
 * export const rename = FormAction.define({
 *   input: Schema.Struct({ title: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter a title" })) }),
 *   success: Schema.Struct({ id: Schema.String, title: Schema.String }),
 *   error: Schema.String,
 * })
 * ```
 *
 * @since 0.1.0
 * @category Forms
 */
export const define = <I extends Schema.Codec<unknown, ActionFields>, A extends Codec, E extends Codec>(options: {
  readonly input: I
  readonly success: A
  readonly error: E
}): Definition<I, A, E> => {
  const spec = Object.freeze({ input: options.input, success: options.success, error: options.error })
  if (holdsRedacted(spec.success) || holdsRedacted(spec.error))
    throw new InvalidDeclaration({
      api: "FormAction.define",
      reason: "redacted-schema",
      subject: "the success or error codec",
    })
  checkErrorStatus(spec.error, "FormAction.define", "the error codec")
  const form: Definition<I, A, E> = {
    ...spec,
    [contractOf]: spec,
    run: Effect.fn("FormAction.submit")(function* ({ url, intent, formData }) {
      const receive = yield* ReceiveTiming
      const send = yield* FormFetch
      const packet = yield* Effect.tryPromise({
        try: async (signal) => {
          const body = new FormData()
          for (const [key, value] of formData) body.append(key, value)
          body.set("intent", intent)
          const response = await send(url, {
            method: "POST",
            mode: "same-origin",
            credentials: "same-origin",
            redirect: "error",
            headers: { accept: actionMediaType, ...(receive ? { [header]: "1" } : {}) },
            body,
            signal,
          })
          if (receive) {
            const timing = timingFrom(response.headers.get(header))
            if (timing) receive(timing)
          }
          if (response.headers.get("content-type")?.split(";")[0] !== actionMediaType) {
            await response.body?.cancel()
            return { response, text: null }
          }
          // Keep the fetch signal alive through the body, including a slow response.
          return { response, text: await response.text() }
        },
        catch: (cause) => new FormRequestError({ status: 0, message: "Could not confirm the form submission.", cause }),
      })
      const invalid = (cause: unknown) =>
        new FormRequestError({
          status: packet.response.status,
          message: "The server could not complete the form submission.",
          cause,
        })
      const { status } = packet.response
      if (packet.text === null)
        return yield* invalid("The answer (HTTP " + status + ") was not " + actionMediaType + ".")
      const reply = yield* Schema.decodeUnknownEffect(replyBody)(packet.text).pipe(Effect.mapError(invalid))
      if (reply._tag === "Failure") {
        const error = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(spec.error))(reply.value).pipe(
          Effect.mapError(invalid),
        )
        return yield* Effect.fail(error)
      }
      if (!packet.response.ok) return yield* invalid("A success came with HTTP " + status + ".")
      const result = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(spec.success))(reply.value).pipe(
        Effect.mapError(invalid),
      )
      yield* acceptLocation(packet.response.headers, url, invalid)
      return result
    }),
  }
  return Object.freeze(form)
}

/**
 * Every value a form sent under one name, decoded with `item`: a list whether the name
 * came once, more than once, or not at all (no checkbox checked is `[]`).
 *
 * ```ts
 * input: Schema.Struct({ tags: FormAction.many(Schema.String), photos: FormAction.many(Schema.File) })
 * ```
 *
 * @since 0.2.0
 * @category Forms
 */
export const many = <S extends Schema.Codec<unknown, string> | Schema.Codec<unknown, File>>(item: S) =>
  Schema.Union([Schema.Array(item), item]).pipe(
    Schema.decodeTo(
      Schema.Array(Schema.toType(item)),
      SchemaTransformation.transform({
        decode: (sent): ReadonlyArray<S["Type"]> => listOf(sent),
        encode: (list) => list,
      }),
    ),
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  )

/** One value or all of them, as a list. A value is text or a file, never itself a list,
 * so an array is all of them: the casts only restore the element type the guard drops. */
const listOf = <A>(sent: A | ReadonlyArray<A>): ReadonlyArray<A> =>
  Schema.is(Schema.Array(Schema.Unknown))(sent) ? (sent as ReadonlyArray<A>) : [sent as A]

/**
 * Forms whose contract the browser and the server share: `define` one, decode a field
 * sent any number of times with `many`, and set the `fetch` a form posts with through
 * `Fetch`.
 *
 * @since 0.1.0
 * @category Forms
 */
export const FormAction = {
  define,
  many,
  /**
   * The `fetch` a form posts with: the global one unless a Layer provides another (a
   * test's, or one that adds a header to every submission). Read when the form is sent.
   *
   * @since 0.2.0
   * @category Forms
   */
  Fetch: FormFetch,
}
