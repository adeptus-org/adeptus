import { Boolean as Bool, Option } from "effect"
import type { Journal } from "@adeptus/core"

type RouterEvent = Journal.RouterEvent

export const journalEvents = (
  events: ReadonlyArray<RouterEvent>,
  since?: number,
  limit?: number,
): ReadonlyArray<RouterEvent> => {
  const filtered = Option.match(Option.fromUndefinedOr(since), {
    onNone: () => events,
    onSome: (seq) => events.filter((e) => e.seq > seq),
  })
  return Option.match(Option.fromUndefinedOr(limit), {
    onNone: () => filtered,
    onSome: (count) => filtered.slice(-Math.max(1, count)),
  })
}

// seq belongs to the router and may restart or be 0 on synthetic events.
// The bridge cursor counts accepted arrivals, including across ring eviction/clear.
export const journalPage = (
  events: ReadonlyArray<RouterEvent>,
  cursor: number,
  after?: number,
  limit?: number,
  since?: number,
) =>
  Option.match(Option.fromUndefinedOr(after), {
    onNone: () => ({ events: journalEvents(events, since, limit), cursor, truncated: false }),
    onSome: (offset) => {
      const oldest = cursor - events.length
      const truncated = offset < oldest || offset > cursor
      const first = Bool.match(truncated, { onTrue: () => oldest, onFalse: () => offset })
      const index = first - oldest
      const page = events.slice(index, index + (limit ?? events.length))
      return { events: page, cursor: first + page.length, truncated }
    },
  })
