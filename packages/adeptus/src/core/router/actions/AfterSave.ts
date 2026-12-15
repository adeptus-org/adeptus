import { Array as Arr, Effect, Match, Option, type Scope } from "effect"
import { changesFragment, Navigation, navigateOptions, RouterInfo } from "../../Navigation"
import { fromPorts } from "../../store/Store"
import { reportBackground } from "../Background"
import { ShippedAnswers } from "../firstscreen/Shipped"
import { RouterNavigations } from "../navigation/Navigations"
import { KeysShown } from "../resources/KeysShown"
import { Refresh, Refreshing } from "../resources/Refresh"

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
  const { visibleKeys } = yield* KeysShown
  const store = yield* fromPorts
  const refreshing = yield* Refreshing
  const shipped = yield* ShippedAnswers

  const expire = (keys: ReadonlyArray<string>) =>
    Arr.match(keys, {
      onEmpty: () => Effect.succeed<ReadonlyArray<string>>([]),
      onNonEmpty: (names) => store.expire(names),
    })

  return ({ done, destination, named, own, scope, isCurrent, ownsScreen }: Save) => {
    const targets = [...Option.toArray(own), ...Option.getOrElse(named, () => [])]
    const expireHere = (keys: ReadonlyArray<string>) => Effect.asVoid(Effect.when(expire(keys), Effect.sync(isCurrent)))

    const revalidate = Effect.gen(function* () {
      const expired = yield* expire(targets)
      yield* done
      // Following already refreshes expired keys. Release late SSR answers
      // before refreshing the rest of the screen in the background.
      const except = new Set([...Option.toArray(own), ...expired])
      const refresh = Effect.suspend(() =>
        Effect.andThen(shipped.releaseExpired(visibleKeys()), refreshing.refreshBehind(Refresh.AllExcept({ except }))),
      )
      yield* Effect.when(
        Effect.forkIn(refresh, scope),
        Effect.sync(() => isCurrent() && Option.isNone(named)),
      )
    })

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
            .afterAction(to)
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
