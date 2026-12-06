// A query over a value a test makes: what a resource was when it could be a bare Effect.
// Resources are queries now (Route.query); a test that only needs some value there
// makes a query of it, and provides its Layer.
import { Effect, Schema } from "effect"
import { Query } from "../../src/router"

export const valueQuery = <S extends Query.NoServices, E extends Query.NoServices = typeof Schema.Never, R = never>(
  name: string,
  success: S,
  value: Effect.Effect<S["Type"], E["Type"], R>,
  options: { readonly error?: E; readonly staleTime?: `${number} ${"millis" | "seconds" | "minutes"}` } = {},
) => {
  class ValueQuery extends Query.Service<ValueQuery>()(name, {
    success,
    ...(options.error ? { error: options.error } : {}),
    staleTime: options.staleTime ?? "1 minute",
  }) {}
  return { query: ValueQuery, layer: ValueQuery.toLayer(() => value) }
}
