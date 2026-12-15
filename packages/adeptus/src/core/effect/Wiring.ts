import { Context, Effect, Layer, Scope } from "effect"

/**
 * Services made one after another, each with those made before it in hand, and no
 * Layer between them.
 *
 * A Layer gives every service a MemoMap entry, a scope of its own and a finalizer to
 * close it: worth it for what lives as long as the app, a cost paid on every request
 * for what a router is made of, which a server makes for each one. Pieces of a wiring
 * live as long as the scope they are made in, and are made once each, in the order
 * they are added: what one reads is added before it.
 */
export interface Wiring<A, E, R> {
  /** Makes the services, then runs `use` with them, in hand and provided. */
  readonly use: <B, E2, R2>(
    use: (made: Context.Context<A>) => Effect.Effect<B, E2, R2>,
  ) => Effect.Effect<B, E | E2, R | Exclude<R2, A>>
}

/** What one module adds to a wiring: the services it makes, from those it reads. */
export type Piece<I, E = never, R = never> = Effect.Effect<Context.Context<I>, E, R>

/** One service, made by `make`. */
export const piece = <I, S, E, R>(key: Context.Key<I, S>, make: Effect.Effect<S, E, R>): Piece<I, E, R> =>
  Effect.map(make, (service) => Context.make(key, service))

/** A piece made alone, as a Layer: for whoever builds it outside a wiring (a test). */
export const layer = <I, E, R>(made: Piece<I, E, R>): Layer.Layer<I, E, Exclude<R, Scope.Scope>> =>
  Layer.effectContext(made)

/** A wiring that starts from services already made. */
export const from = <A>(made: Context.Context<A>): Wiring<A, never, never> => ({
  use: (use) => Effect.provide(use(made), made),
})

/** Adds a piece, made with every service added before it. */
export const add =
  <I, E1, R1>(next: Piece<I, E1, R1>) =>
  <A, E, R>(self: Wiring<A, E, R>): Wiring<A | I, E | E1, R | Exclude<R1, A>> => ({
    use: <B, E2, R2>(use: (made: Context.Context<A | I>) => Effect.Effect<B, E2, R2>) =>
      // `Exclude<Exclude<R2, I> | R1, A>` is `Exclude<R2, A | I> | Exclude<R1, A>`, which
      // TypeScript does not see of type parameters.
      self.use((made) =>
        Effect.flatMap(next, (more) => Effect.provide(use(Context.merge(made, more)), more)),
      ) as Effect.Effect<B, E | E1 | E2, R | Exclude<R1, A> | Exclude<R2, A | I>>,
  })

/** Makes the services of a wiring, in the scope of the fiber that runs it. */
export const build = <A, E, R>(self: Wiring<A, E, R>): Effect.Effect<Context.Context<A>, E, R> =>
  self.use(Effect.succeed)
