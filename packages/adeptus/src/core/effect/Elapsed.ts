import { Duration, Number as Num } from "effect"

/** Both samples must come from the same monotonic clock. Keep the full
 * precision for lifetimes. Only the journal and response headers round. */
export const elapsedMillis = (start: bigint, end: bigint) => Duration.toMillis(Duration.nanos(end - start))

export const recordedMillis = (start: bigint, end: bigint, precision = 1) =>
  Num.round(Math.max(0, elapsedMillis(start, end)), precision)
