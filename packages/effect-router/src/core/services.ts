import { Context, Effect, Scope, Tracer } from "effect"
import { unsafeCoerce } from "./coerce"

/**
 * A context captured to be provided later, without what belongs to the fiber that
 * captured it: its Scope and its parent span. Provided as captured, they would take the
 * place of those of the fiber that runs the work: its finalizers would wait for the
 * capturer's scope to close, and its spans would hang from a span that has ended.
 */
export const appServices = <R>(context: Context.Context<R>): Context.Context<R> =>
  // Neither is a service a route asks the app for, so what the context gives stays `R`.
  unsafeCoerce<Context.Context<R>>(Context.omit(Scope.Scope, Tracer.ParentSpan)(context))

const withoutParentSpan = <R>(context: Context.Context<R>): Context.Context<R> =>
  // A parent span is no service of `R`'s either.
  unsafeCoerce<Context.Context<R>>(Context.omit(Tracer.ParentSpan)(context))

/**
 * Runs an Effect with no parent span: for what outlives the span it is started under
 * (a runtime for the browser's callbacks, a loop that lasts as long as the router).
 * Its spans start traces of their own, one for each navigation, action or update,
 * instead of hanging for the life of the app from a span that has ended.
 */
export const detached = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.updateContext(effect, (context: Context.Context<R>) => withoutParentSpan(context))
