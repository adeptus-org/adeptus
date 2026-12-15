import { Array as Arr, Config, Context, Effect, Layer, Option, Redacted, SynchronizedRef } from "effect"
import { SignInRefused, type Task, TaskNotFound } from "./tasks"

/** What a write may change of a task. */
export type Change = Partial<Omit<Task, "id">>

/**
 * Where each account's tasks are kept. Every operation names the owner, and a task
 * of another owner is as absent as one that never existed. `memory` keeps them in the
 * server's memory; a database Layer (D1, SQLite, Postgres) with the same interface
 * replaces it without touching a page or an action.
 */
export class TaskStore extends Context.Service<
  TaskStore,
  {
    readonly list: (owner: string) => Effect.Effect<ReadonlyArray<Task>>
    readonly find: (owner: string, id: string) => Effect.Effect<Task, TaskNotFound>
    readonly create: (owner: string, draft: { readonly title: string; readonly due: string }) => Effect.Effect<Task>
    readonly update: (owner: string, id: string, change: Change) => Effect.Effect<Task, TaskNotFound>
    readonly remove: (owner: string, id: string) => Effect.Effect<string, TaskNotFound>
  }
>()("tasks/TaskStore") {
  /** Tasks kept in memory for as long as the server runs, starting from `seed`. */
  static readonly memory = (seed: ReadonlyArray<Owned>) =>
    Layer.effect(
      TaskStore,
      Effect.gen(function* () {
        const state = yield* SynchronizedRef.make<State>({ next: seed.length + 1, tasks: seed })
        const owned = (owner: string, id: string) => (entry: Owned) => entry.owner === owner && entry.task.id === id
        const located = (tasks: ReadonlyArray<Owned>, owner: string, id: string) =>
          Effect.fromOption(Arr.findFirstIndex(tasks, owned(owner, id))).pipe(
            Effect.mapError(() => new TaskNotFound({ id })),
          )

        return TaskStore.of({
          list: (owner) =>
            Effect.map(SynchronizedRef.get(state), ({ tasks }) =>
              tasks.filter((entry) => entry.owner === owner).map((entry) => entry.task),
            ),
          find: (owner, id) =>
            Effect.flatMap(SynchronizedRef.get(state), ({ tasks }) =>
              Effect.map(located(tasks, owner, id), (index) => tasks[index].task),
            ),
          create: (owner, draft) =>
            SynchronizedRef.modify(state, ({ next, tasks }): [Task, State] => {
              const task: Task = { id: String(next), title: draft.title, notes: "", due: draft.due, done: false }
              return [task, { next: next + 1, tasks: [...tasks, { owner, task }] }]
            }),
          update: (owner, id, change) =>
            SynchronizedRef.modifyEffect(state, ({ next, tasks }) =>
              Effect.map(located(tasks, owner, id), (index): [Task, State] => {
                const task = { ...tasks[index].task, ...change }
                return [task, { next, tasks: tasks.map((entry, at) => (at === index ? { owner, task } : entry)) }]
              }),
            ),
          remove: (owner, id) =>
            SynchronizedRef.modifyEffect(state, ({ next, tasks }) =>
              Effect.map(located(tasks, owner, id), (index): [string, State] => [
                id,
                { next, tasks: Arr.remove(tasks, index) },
              ]),
            ),
        })
      }),
    )
}

interface Owned {
  readonly owner: string
  readonly task: Task
}
interface State {
  readonly next: number
  readonly tasks: ReadonlyArray<Owned>
}

/** The tasks each demo account starts with. */
export const demoTasks: ReadonlyArray<Owned> = [
  {
    owner: "ada",
    task: { id: "1", title: "Annotate the Menabrea paper", notes: "Notes A to G.", due: "2026-12-31", done: false },
  },
  { owner: "ada", task: { id: "2", title: "Tabulate Bernoulli numbers", notes: "", due: "", done: false } },
  { owner: "ada", task: { id: "3", title: "Write to Babbage", notes: "", due: "", done: true } },
  { owner: "grace", task: { id: "4", title: "Find the moth in relay 70", notes: "Panel F.", due: "", done: false } },
  {
    owner: "grace",
    task: { id: "5", title: "Draft the A-0 compiler manual", notes: "", due: "2027-01-15", done: false },
  },
]

/**
 * Who may sign in. The demo keeps two accounts and their passwords in memory to stay
 * self-contained; a real app looks the account up in its database and compares a
 * password hash (scrypt or Argon2), never a stored password.
 */
export class Accounts extends Context.Service<
  Accounts,
  {
    readonly check: (name: string, password: string) => Effect.Effect<string, SignInRefused>
  }
>()("tasks/Accounts") {
  static readonly demo = Layer.sync(Accounts, () => {
    const passwords: ReadonlyMap<string, string> = new Map([
      ["ada", "lovelace-1815"],
      ["grace", "hopper-1906"],
    ])
    return Accounts.of({
      check: (name, password) =>
        Option.match(
          Option.filter(Option.fromUndefinedOr(passwords.get(name)), (expected) => expected === password),
          {
            onNone: () => Effect.fail(new SignInRefused()),
            onSome: () => Effect.succeed(name),
          },
        ),
    })
  })
}

/**
 * The key that signs session cookies: `SESSION_SECRET`, at least 32 characters. Only
 * a development server or a test, never a production build, falls back to a fixed
 * development key when it is not set.
 */
export class SessionSecret extends Context.Service<SessionSecret, Redacted.Redacted<string>>()("tasks/SessionSecret") {
  static readonly layer = Layer.effect(
    SessionSecret,
    Effect.gen(function* () {
      const configured = Config.Redacted("SESSION_SECRET")
      return yield* import.meta.env.PROD
        ? configured
        : configured.pipe(Config.withDefault(Redacted.make("development-only key, never used by a production build")))
    }),
  )
}
