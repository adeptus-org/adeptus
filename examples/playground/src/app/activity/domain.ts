import { Schema } from "effect"

// The studio's activity feed, as the API answers it.

export const ActivityItem = Schema.Struct({
  when: Schema.String,
  what: Schema.String,
})
export type ActivityItem = typeof ActivityItem.Type

export const Activity = Schema.Struct({
  generatedAt: Schema.String,
  items: Schema.Array(ActivityItem),
})
export type Activity = typeof Activity.Type

export class ActivityUnavailable extends Schema.TaggedError<ActivityUnavailable>()("ActivityUnavailable", {
  message: Schema.String,
}) {}
