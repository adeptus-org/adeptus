// Waiting, on the live clock, for work that runs behind a test: until what the test
// expects holds, not for a pause whose length the test bets on. A loaded machine
// stretches the wait; the assertions after it stay as exact as they were.
import { Effect, Schedule } from "effect"

/** How long `eventually` waits at most: a budget for a busy machine, met at once on an idle one. */
const budget = "10 seconds"

/** Waits until `holds` says so, or the budget ran out; what follows asserts it. */
export const eventually = (holds: () => boolean): Effect.Effect<void> =>
  Effect.sync(holds).pipe(
    Effect.repeat({ until: (held) => held, schedule: Schedule.spaced("1 millis") }),
    Effect.timeoutOption(budget),
    Effect.asVoid,
  )
