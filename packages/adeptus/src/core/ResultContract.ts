import { Effect, Schema } from "effect"

// Codec is covariant. Check the reverse direction with a function property
// whose argument is tied to the decoded Type, even on an abstract Codec.
// Unlike `make`, typed examples never use the schema's constructor input.
// No annotation is installed at runtime.
export type OutputCodec<A> = Schema.Codec<A, unknown> & {
  readonly annotateKey: (annotations: Schema.Annotations.Key<NoInfer<A>>) => unknown
}

/** A result is independent of where it was read or how it gets to a reader. */
export interface ResultContract<
  Success extends Schema.Codec<unknown, unknown>,
  Failure extends Schema.Codec<unknown, unknown>,
> {
  readonly success: Success
  readonly error: Failure
}

/** The identity and evidence needed to exchange a result. No fetcher, cache
 * policy or dummy argument schema is needed to describe an Effect loader. */
export interface ReadContract<A = unknown, E = unknown> extends ResultContract<
  Schema.Codec<A, unknown>,
  Schema.Codec<E, unknown>
> {
  readonly name: string
}

export class ReadContractMismatch extends Schema.TaggedError<ReadContractMismatch>()("ReadContractMismatch", {
  nameOfRead: Schema.String,
  channel: Schema.Literals(["success", "error"]),
  issue: Schema.String,
}) {
  override get message() {
    return `The value from ${this.nameOfRead} does not match its ${this.channel} schema: ${this.issue}`
  }
}

/** Check the decoded side, never run a wire transformation on an app value. */
export const checked = <A>(
  nameOfRead: string,
  channel: ReadContractMismatch["channel"],
  codec: Schema.Codec<A, unknown>,
  value: unknown,
) =>
  Schema.decodeUnknownEffect(Schema.toType(codec))(value).pipe(
    Effect.catch((issue) => Effect.die(new ReadContractMismatch({ nameOfRead, channel, issue: issue.message }))),
  )

export const checkedFailure = <E>(contract: ReadContract<unknown, E>, error: unknown) =>
  Effect.flatMap(checked(contract.name, "error", contract.error, error), Effect.fail)

export const sameData = (a: ReadContract, b: ReadContract) => a.name === b.name && a.success.ast === b.success.ast
export const sameResult = (a: ReadContract, b: ReadContract) => sameData(a, b) && a.error.ast === b.error.ast
