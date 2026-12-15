import { Array as Arr, Effect, Option, Result } from "effect"
import { JournalWriter } from "../journal/Writer"
import { ScreenState } from "../router/screen/Screens"
import type { State } from "../router/screen/State"
import { diffStates } from "./StateDiff"

const capacity = 500

/** One scoped observer per inspected router. Keep only published states, paired
 * with the last journal event written when each state reached the screen. */
export const record = /*#__PURE__*/ Effect.gen(function* () {
  const { now, subscribeDrawer } = yield* ScreenState
  const writer = yield* JournalWriter
  const frames: Array<{ readonly seq: number; readonly state: State }> = []
  const keep = (state: State): Result.Result<void> => {
    frames.push({ seq: writer.last(), state })
    if (frames.length > capacity) frames.shift()
    return Result.succeed(undefined)
  }
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      keep(now())
      return subscribeDrawer(keep, false)
    }),
    (unsubscribe) =>
      Effect.sync(() => {
        unsubscribe()
        frames.length = 0
      }),
  )
  const stateAt = (seq: number) =>
    Option.map(
      Option.orElse(
        Arr.findLast(frames, (frame) => frame.seq <= seq),
        () => Arr.head(frames),
      ),
      (frame) => frame.state,
    )
  const diffAt = (from: number, to: number) =>
    Option.getOrElse(Option.zipWith(stateAt(from), stateAt(to), diffStates), () => [])
  return { stateAt, diffAt }
})
