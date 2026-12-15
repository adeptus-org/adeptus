import { Effect, Option, Schema, Stream } from "effect"

/** What a form submission may weigh unless the handler says otherwise: 1 MiB. */
export const DEFAULT_MAX_FORM_BYTES = 1024 * 1024

/** A submission heavier than the handler accepts. Answered with 413 before it is parsed. */
export class FormTooLarge
  extends /*#__PURE__*/ Schema.TaggedError<FormTooLarge>()("FormTooLarge", {
    limit: Schema.Number,
  })
{
  override get message() {
    return `The form submission is larger than ${this.limit} bytes.`
  }
}

/** A body that could not be read or is not a form. Answered with 400. */
export class UnreadableForm extends /*#__PURE__*/ Schema.TaggedError<UnreadableForm>()("UnreadableForm", {}) {
  override get message() {
    return "The request body is not a readable form."
  }
}

const decodeLength = /*#__PURE__*/ Schema.decodeUnknownOption(Schema.FiniteFromString)

interface Read {
  size: number
  readonly chunks: Array<Uint8Array>
}

/** The request's form, read only up to `limit` bytes: a declared Content-Length over
 * it is refused before reading, and a body that grows past it is cancelled. */
export const readForm = /*#__PURE__*/ Effect.fnUntraced(function* (
  request: Request,
  limit: number,
): Effect.fn.Return<FormData, FormTooLarge | UnreadableForm> {
  const declared = Option.flatMap(Option.fromNullOr(request.headers.get("content-length")), decodeLength)
  if (Option.exists(declared, (length) => length > limit)) return yield* new FormTooLarge({ limit })
  const body = request.body
  const read =
    body === null
      ? { size: 0, chunks: [] }
      : yield* Stream.runFoldEffect(
          Stream.fromReadableStream({ evaluate: () => body, onError: () => new UnreadableForm() }),
          (): Read => ({ size: 0, chunks: [] }),
          (read, chunk) => {
            read.size += chunk.byteLength
            read.chunks.push(chunk)
            return read.size > limit ? Effect.fail(new FormTooLarge({ limit })) : Effect.succeed(read)
          },
        )
  const bytes = new Uint8Array(read.size)
  read.chunks.reduce((offset, chunk) => {
    bytes.set(chunk, offset)
    return offset + chunk.byteLength
  }, 0)
  const headers = new Headers()
  const type = request.headers.get("content-type")
  if (type !== null) headers.set("content-type", type)
  return yield* Effect.tryPromise({
    try: () => new Response(bytes, { headers }).formData(),
    catch: () => new UnreadableForm(),
  })
})
