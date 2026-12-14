import { Schema } from "effect"
import { Query } from "@adeptus/core"
import { Task, TaskId, TaskNotFound, TasksUnavailable } from "./tasks"

// The reads the pages make. The server answers them for the account of the signed
// cookie (`app.server.ts`); the browser asks the same server through the endpoints.

export class MyTasks extends Query.Service<MyTasks>()("tasks/MyTasks", {
  success: Schema.Array(Task),
  error: TasksUnavailable,
}) {}

export class TaskById extends Query.Service<TaskById>()("tasks/TaskById", {
  args: { id: TaskId },
  success: Task,
  error: Schema.Union([TaskNotFound, TasksUnavailable]),
}) {}

const onTransportError = () => new TasksUnavailable()

export const queries = [
  Query.endpoint(MyTasks, { path: "/_data/tasks", onTransportError }),
  Query.endpoint(TaskById, { path: "/_data/task", onTransportError }),
]
