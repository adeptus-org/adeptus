import { Array as Arr, Option } from "effect"
import type { ActionRunData, State } from "./State"

// What the router publishes is frozen: the fields it publishes under a route id, each
// frozen once, as it first appears.

/** Protect the fields the router publishes under a route id. Data returned by the
 * app, the source element and the domain error inside a LoadFailed remain its own. */
export function freezeState(state: State, previous?: State): State {
  const { screen, actions, runs, pending, linkFailure, origin } = state
  if (screen !== previous?.screen) freezeScreen(screen, previous?.screen)
  if (actions !== previous?.actions) {
    Object.values(actions).forEach(freezeRun)
    Object.freeze(actions)
  }
  if (runs !== previous?.runs) {
    runs.forEach(freezeRun)
    Object.freeze(runs)
  }
  if (pending !== previous?.pending) Object.freeze(pending)
  const failures = [
    Option.flatMap(Option.fromNullishOr(linkFailure), (one) => changedFrom(one, previous?.linkFailure)),
    Option.flatMap(Option.fromNullishOr(origin), (one) => changedFrom(one, previous?.origin)),
  ]
  for (const failure of Arr.getSomes(failures)) {
    Object.freeze(failure.error)
    Object.freeze(failure)
  }
  return Object.freeze(state)
}

/** `now`, when it is not what it was `before`: only a new value needs freezing. */
const changedFrom = <A>(now: A, before: unknown): Option.Option<A> => Option.liftPredicate(now, (now) => now !== before)

/** A field of a screen, frozen where the screen has it (a frozen `undefined` is itself). */
const freezeField = (screen: object, name: string) => Object.freeze(Reflect.get(screen, name))

function freezeScreen(screen: State["screen"], previous: State["screen"] | undefined): void {
  freezeField(screen, "params")
  freezeField(screen, "search")
  const layoutsBefore = Option.flatMap(Option.fromUndefinedOr(previous), (previous) =>
    Option.liftPredicate(Reflect.get(previous, "layouts"), Array.isArray),
  )
  const layouts: unknown = Reflect.get(screen, "layouts")
  if (Array.isArray(layouts) && !Option.contains(layoutsBefore, layouts)) {
    layouts
      .filter((layout) => !Object.isFrozen(layout))
      .forEach((layout) => {
        freezeField(layout, "params")
        freezeField(layout, "search")
        freezeField(layout, "resources")
        freezeField(layout, "refreshError")
        Object.freeze(layout)
      })
    Object.freeze(layouts)
  }
  freezeField(screen, "resources")
  freezeField(screen, "error")
  freezeField(screen, "refreshError")
  Object.freeze(screen)
}

function freezeRun(run: ActionRunData): void {
  if (Object.isFrozen(run)) return
  Object.freeze(run.input)
  Object.freeze(run.error)
  Object.freeze(run)
}
