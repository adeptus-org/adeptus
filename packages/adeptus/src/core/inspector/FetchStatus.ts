import { Boolean as Bool, Context, Effect, Fiber, MutableRef, Option, Schema } from "effect"
import type { Exit } from "effect"
import { identity } from "effect/Function"
import { HttpStatus, type ReadDetails } from "../journal/Event"
import { RouterJournal } from "../journal/Journal"
import { LoadAttempt } from "../store/LoadAttempt"

const isStatus = /*#__PURE__*/ Schema.is(HttpStatus)

class Observation
  extends /*#__PURE__*/ Context.Service<
    Observation,
    {
      readonly owner: NonNullable<typeof LoadAttempt.Service>
      readonly wrap: (send: typeof fetch) => typeof fetch
    }
  >()("adeptus/inspector/FetchStatus") {}

/** The Store gives each producer its own attempt, including retries of the
 * same key. Count requests before dispatch so a rejected Fetch followed by a
 * response cannot be mistaken for a single request. Retain no response data. */
export const capture = <A, E, R>(
  work: Effect.Effect<A, E, R>,
  complete: (exit: Exit.Exit<A, E>, details: ReadDetails) => Effect.Effect<void>,
) =>
  Effect.flatMap(LoadAttempt, (owner) => {
    const count = MutableRef.make(0)
    const code = MutableRef.make(0)
    const wrap =
      (send: typeof fetch): typeof fetch =>
      (input, init) => {
        MutableRef.increment(count)
        return send(input, init).then((response) => {
          MutableRef.set(code, response.status)
          return response
        })
      }
    const observed = Option.match(Option.fromUndefinedOr(owner), {
      onNone: () => work,
      onSome: (owner) => Effect.provideService(work, Observation, { owner, wrap }),
    })
    return Effect.onExit(observed, (exit) => {
      const details = Bool.match(count.current === 1 && isStatus(code.current), {
        onTrue: () => ({ fetchStatus: code.current }),
        onFalse: () => ({}),
      })
      return complete(exit, details)
    })
  })

const measured = <A, E, R>(work: Effect.Effect<A, E, R>, report: (details: ReadDetails) => Effect.Effect<void>) =>
  capture(work, (_, details) => report(details))

/** Select once at router assembly. Disabled journals keep the original effect. */
export const loader = /*#__PURE__*/ Effect.map(RouterJournal, (journal): typeof measured =>
  Bool.match(journal.enabled, { onTrue: () => measured, onFalse: () => identity }),
)

/** A nested read inherits its parent's context but owns another attempt.
 * An AbortSignal only controls cancellation, never attribution. */
export const observe = (context: Context.Context<never>, send: typeof fetch): typeof fetch =>
  Option.match(
    Option.filter(Context.getOption(context, Observation), (sink) => sink.owner === Context.get(context, LoadAttempt)),
    {
      onNone: () => send,
      onSome: ({ wrap }) => wrap(send),
    },
  )

/** A fetch client can be inherited by a nested loader. Check its caller
 * synchronously at dispatch, before entering any promise. Only the currently
 * installed function counts the send, even when several wrappers compose.
 * Detached calls without a fiber have no owner and supply no observation. */
export const bind = (
  context: Context.Context<never>,
  key: Context.Reference<typeof fetch>,
  transport: typeof fetch,
): typeof fetch =>
  Bool.match(Context.getOrUndefined(context, Observation) !== undefined, {
    onFalse: () => transport,
    onTrue: () => {
      const dispatch: typeof fetch = (input, init) => {
        const active = Option.filter(
          Option.fromUndefinedOr(Fiber.getCurrent()),
          (fiber) => Context.get(fiber.context, key) === dispatch,
        )
        const send = Option.match(active, {
          onNone: () => transport,
          onSome: (fiber) => observe(fiber.context, transport),
        })
        return send(input, init)
      }
      return dispatch
    },
  })
