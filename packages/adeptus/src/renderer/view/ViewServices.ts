import { Context, Option, Record, Schema, SubscriptionRef } from "effect"

/** A component asked, as it was drawn, for a service no layout above its page, nor the
 * app, provides. The types refuse it (`WebRouter.define`): thrown only by a view whose
 * needs its type no longer says, or drawn with a `ui` of another level.
 *
 * @since 0.1.0
 * @category Errors
 */
export class ServiceNotProvided
  extends /*#__PURE__*/ Schema.TaggedError<ServiceNotProvided>()("ServiceNotProvided", {
    /** The service's key. */
    service: Schema.String,
  })
{
  override get message() {
    return `A component uses ${this.service}, which no layout above its page provides, nor the app.`
  }
}

/** What a component declares it uses, by the names its draw reads them under.
 *
 * @since 0.1.0
 * @category Components
 */
export type Uses = Readonly<Record<string, Context.Key<never, unknown> | Context.Key<unknown, unknown>>>

/** Each declared service as the component's draw is handed it: its value.
 *
 * @since 0.1.0
 * @category Components
 */
export type Resolved<U extends Uses> = { readonly [K in keyof U]: Context.Service.Shape<U[K]> }

/** What a component's uses ask of the layouts above its page: each service's identifier.
 *
 * @since 0.1.0
 * @category Components
 */
export type UsesOf<U extends Uses> = { readonly [K in keyof U]: Context.Service.Identifier<U[K]> }[keyof U]

/** The refs of its services a component follows, by the names its draw reads their
 * values under. Each is a `SubscriptionRef`, of whatever it holds. */
export type Follows<F> = { readonly [K in keyof F]: SubscriptionRef.SubscriptionRef<HeldBy<F[K]>> }
export type HeldBy<Ref> = Ref extends SubscriptionRef.SubscriptionRef<infer A> ? A : never

/** What each followed ref holds as the component is drawn. */
export type Now<F> = { readonly [K in keyof F]: HeldBy<F[K]> }

/** What each of a component's refs holds now, under its name. */
export const heldNow = <F extends Follows<F>>(refs: F | undefined): Now<F> => {
  const now: { [K in keyof F]?: HeldBy<F[K]> } = {}
  if (refs)
    for (const name of Object.keys(refs).filter((key): key is Extract<keyof F, string> => key in refs)) {
      now[name] = SubscriptionRef.getUnsafe<HeldBy<F[typeof name]>>(refs[name])
    }
  // Every name of the refs was given its value just above.
  return now as Now<F>
}

/** Named services of this view's level. Record.map preserves keys, but gives
 * them one common value type instead of each service's own shape. */
export const resolveUses = <U extends Uses>(uses: U | undefined, services: Context.Context<never>): Resolved<U> =>
  Record.map(uses ?? {}, (key) =>
    Option.getOrThrowWith(Context.getOption(services, key), () => new ServiceNotProvided({ service: key.key })),
  ) as Resolved<U>
