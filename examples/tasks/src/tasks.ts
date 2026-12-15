import { DateTime, Option, Schema, SchemaTransformation } from "effect"
import { FormAction } from "@adeptus/core"

// What the browser and the server share about a task: its shape, the fields of its
// forms with the message each refused value gets, and the errors a write can refuse with.

export const TaskId = Schema.String.check(Schema.isPattern(/^\d{1,9}$/, { message: "This task does not exist." }))

/** A due date is a calendar day, or "" for none. */
const isCalendarDay = (day: string) =>
  Option.exists(DateTime.make(day + "T00:00:00Z"), (parsed) => DateTime.formatIsoDate(parsed) === day)

export const Due = Schema.String.check(
  Schema.makeFilter((day: string) => day === "" || isCalendarDay(day), { message: "Use a date such as 2026-12-31." }),
)

export const Task = Schema.Struct({
  id: TaskId,
  title: Schema.String,
  notes: Schema.String,
  due: Due,
  done: Schema.Boolean,
})
export type Task = typeof Task.Type

const Title = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Give the task a title." }),
  Schema.isMaxLength(80, { message: "Keep the title under 80 characters." }),
)
const Notes = Schema.Trim.check(Schema.isMaxLength(500, { message: "Keep the notes under 500 characters." }))

/** The state a toggle button asks for, as the text of its form field. */
const Done = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (value) => value === "true",
      encode: (done) => (done ? "true" : "false"),
    }),
  ),
)

/** The task a write named no longer exists, or belongs to someone else: a 404, for
 * its page, its data endpoint and its forms alike. */
export class TaskNotFound extends Schema.TaggedError<TaskNotFound>()(
  "TaskNotFound",
  { id: Schema.String },
  { httpApiStatus: 404 },
) {
  override get message() {
    return "This task no longer exists."
  }
}

/** The server could not be reached, or answered something unreadable. */
export class TasksUnavailable extends Schema.TaggedError<TasksUnavailable>()("TasksUnavailable", {}) {
  override get message() {
    return "Your tasks could not be loaded. Try again in a moment."
  }
}

/** A name and password that match no account. */
export class SignInRefused extends Schema.TaggedError<SignInRefused>()("SignInRefused", {}) {
  override get message() {
    return "That name and password do not match an account."
  }
}

export const createTask = FormAction.define({
  input: Schema.Struct({ title: Title, due: Due }),
  success: Task,
  error: Schema.Never,
})

export const toggleTask = FormAction.define({
  input: Schema.Struct({ id: TaskId, done: Done }),
  success: Task,
  error: TaskNotFound,
})

export const removeTask = FormAction.define({
  input: Schema.Struct({ id: TaskId }),
  success: TaskId,
  error: TaskNotFound,
})

export const editTask = FormAction.define({
  input: Schema.Struct({ title: Title, notes: Notes, due: Due }),
  success: Task,
  error: TaskNotFound,
})

export const signIn = FormAction.define({
  input: Schema.Struct({
    name: Schema.Trim.check(Schema.isNonEmpty({ message: "Enter your user name." })),
    password: Schema.String.check(Schema.isNonEmpty({ message: "Enter your password." })),
  }),
  success: Schema.String,
  error: SignInRefused,
})

export const signOut = FormAction.define({
  input: Schema.Struct({}),
  success: Schema.Boolean,
  error: Schema.Never,
})
