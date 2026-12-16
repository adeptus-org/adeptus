import { Array as Arr, Boolean as Bool, Effect, Match, Option, type Scope } from "effect"
import { changesFragment, Navigation, navigateOptions, RouterInfo } from "../../Navigation"
import { fromPorts } from "../../store/Store"
import { ExpiryOrigin } from "../../cache/Invalidation"
import { reportBackground } from "../Background"
import { RouterNavigations } from "../navigation/Navigations"
import { KeysShown } from "../resources/KeysShown"
import { Refresh, Refreshing } from "../resources/Refresh"
import { ScreenRefresh } from "../resources/Refreshes"

interface Save {
  readonly done: Effect.Effect<void>
  readonly destination: Option.Option<URL>
  /** None means the whole screen. An explicit empty list invalidates nothing. */
  readonly named: Option.Option<ReadonlyArray<string>>
  /** An optimistic change also expires its own key. */
  readonly own: Option.Option<string>
  readonly scope: Scope.Scope
  readonly isCurrent: () => boolean
  readonly ownsScreen: Effect.Effect<boolean>
}

/** A save either refreshes the current screen or opens a fresh destination.
 * A late redirect can expire data in its session but cannot navigate. */
export const make = /*#__PURE__*/ Effect.fnUntraced(function* () {
  const backend = yield* Navigation
  const navigations = yield* RouterNavigations
  const { owner, visibleKeys, visibleKey } = yield* KeysShown
  const { refreshBehind } = yield* Refreshing
  const store = yield* fromPorts

  const expire = (keys: ReadonlyArray<string>) =>
    Arr.match(keys, {
      onEmpty: () => Effect.succeed<ReadonlyArray<string>>([]),
      onNonEmpty: (names) => store.expire(names),
    })

  return ({ done, destination, named, own, scope, isCurrent, ownsScreen }: Save) => {
    const targets = [...Option.toArray(own), ...Option.getOrElse(named, () => [])]
    const expireHere = (keys: ReadonlyArray<string>) => Effect.asVoid(Effect.when(expire(keys), Effect.sync(isCurrent)))

    // Refreshing is not eviction. Preserve the displayed base for store.update
    // while reads are in flight. An optimistic key does need expiration: when
    // visible, its expiration starts the single refresh for the whole screen.
    const revalidate = Effect.suspend(() =>
      Option.match(named, {
        onSome: () => Effect.andThen(expireHere(targets), done),
        onNone: () =>
          Bool.match(isCurrent() && Option.exists(own, visibleKey), {
            onTrue: () =>
              store
                .expire(targets)
                .pipe(
                  Effect.provideService(ExpiryOrigin, new ScreenRefresh(owner, store.ports.loads.current())),
                  Effect.andThen(done),
                ),
            onFalse: () =>
              Effect.andThen(
                Effect.andThen(expireHere(targets), done),
                Effect.asVoid(
                  Effect.when(
                    Effect.forkIn(refreshBehind(Refresh.Screen({ batch: [] })), scope),
                    Effect.sync(isCurrent),
                  ),
                ),
              ),
          }),
      }),
    )

    const follow = (to: URL) => {
      // A POST can delete the page we are leaving. Wait for the destination
      // before expiring its old keys so the source cannot reload in between.
      const leaving = Option.match(named, { onNone: visibleKeys, onSome: () => [] })
      const expireLeft = Effect.suspend(() => {
        const shown = new Set(visibleKeys())
        return expireHere([...targets, ...leaving.filter((key) => !shown.has(key))])
      })
      return Effect.asVoid(
        Effect.forkIn(
          navigations
            .afterAction(to, Option.isNone(named))
            .pipe(
              Effect.ensuring(expireLeft),
              Effect.catchCause(reportBackground("Could not follow a successful form submission")),
            ),
          scope,
          { startImmediately: true },
        ),
      )
    }

    const redirect = (to: URL) =>
      Effect.flatMap(Effect.all({ current: ownsScreen, from: backend.currentUrl }), ({ current, from }) =>
        Match.value({ current, fragment: changesFragment(from, to) }).pipe(
          Match.when({ current: false }, () => expireHere(targets)),
          // A fragment navigation skips the loaders, so the same screen still needs a refresh.
          Match.when({ fragment: true }, () =>
            Effect.andThen(backend.navigate(to.href, navigateOptions("replace", RouterInfo.make({}))), revalidate),
          ),
          Match.orElse(() => follow(to)),
        ),
      )

    return Option.match(destination, {
      onNone: () => revalidate,
      onSome: (to) => Effect.andThen(done, () => redirect(to)),
    })
  }
})
