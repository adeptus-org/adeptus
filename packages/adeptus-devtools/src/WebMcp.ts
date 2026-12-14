import { Boolean as Bool, Effect, Option, Predicate, type Scope } from "effect"
import { constVoid } from "effect/Function"
import { Journal } from "@adeptus/core"
import { journalPage } from "./JournalPage"
import { makeMetadata, withoutActionFields } from "./Metadata"
import { readQuery, readTools } from "./Queries"

export interface Tool {
  readonly name: string
  readonly description: string
  readonly inputSchema: {
    readonly type: "object"
    readonly properties: Readonly<Record<string, unknown>>
    readonly required?: ReadonlyArray<string>
    readonly additionalProperties: false
  }
  readonly annotations: { readonly readOnlyHint: true; readonly debugging: true; readonly untrustedContentHint: true }
  readonly execute: (args?: unknown) => Promise<unknown>
}

interface ModelContext {
  readonly registerTool: (tool: Tool, options: { readonly signal: AbortSignal }) => void | Promise<void>
  readonly unregisterTool?: (name: string) => void | Promise<void>
}

const isModelContext = (value: unknown): value is ModelContext =>
  Predicate.hasProperty(value, "registerTool") && typeof value.registerTool === "function"

// Feature detection can itself throw, e.g. in a restricted frame.
const modelContext = Option.liftThrowable((host: unknown) =>
  Option.match(Option.liftPredicate(host, (host) => Predicate.hasProperty(host, "modelContext")), {
    onNone: () => undefined, onSome: (host) => host.modelContext,
  }))
const detect = (host: unknown) => Option.filter(modelContext(host), isModelContext)

const register = (context: ModelContext, tool: Tool, signal: AbortSignal) => {
  // Legacy navigator.modelContext uses explicit removal. Never unregister a
  // tool owned by another layer after a name collision or failed registration.
  const remove = Option.liftThrowable(() => {
    void Promise.resolve(context.unregisterTool?.(tool.name)).catch(constVoid)
  })
  const registered = () => Bool.match(signal.aborted, {
    onTrue: remove,
    onFalse: () => signal.addEventListener("abort", remove, { once: true }),
  })
  const attempt = Option.liftThrowable(() => context.registerTool(tool, { signal }))
  Option.match(attempt(), {
    onNone: constVoid,
    onSome: (pending) => Option.match(Option.fromUndefinedOr(pending), {
      onNone: registered,
      onSome: (done) => { void Promise.resolve(done).then(registered, constVoid) },
    }),
  })
}

/** Create a bounded journal with read-only WebMCP queries scoped to its document.
 * Unsupported browsers use the ordinary journal. Only a query reads retained events. */
export const makeJournal = (
  document: Document,
  options?: { readonly size?: number },
): Effect.Effect<Journal.Kept, never, Scope.Scope> => Effect.gen(function*() {
  const storage = yield* Journal.make(options)
  let cursor = 0
  const kept: Journal.Kept = {
    ...storage,
    record: event => {
      storage.record(withoutActionFields(event))
      cursor++
    },
  }
  const available = Option.orElse(detect(document), () => detect(document.defaultView?.navigator))
  return yield* Option.match(available, {
    onNone: () => Effect.succeed(kept),
    onSome: (context) => Effect.gen(function*() {
      const controller = yield* Effect.acquireRelease(
        Effect.sync(() => new (document.defaultView?.AbortController ?? AbortController)()),
        (controller) => Effect.sync(() => controller.abort()),
      )
      const { signal } = controller
      const metadata = makeMetadata()
      for (const { name, description, properties, required } of readTools) {
        register(context, {
          name, description,
          inputSchema: { type: "object", properties, required, additionalProperties: false },
          annotations: { readOnlyHint: true, debugging: true, untrustedContentHint: true },
          execute: (args = {}) => Bool.match(signal.aborted, {
            onTrue: () => Promise.resolve({ error: "DevTools session closed" }),
            onFalse: () => Effect.runPromise(Effect.map(kept.events, (events) =>
              readQuery({
                getEvents: () => events.map(metadata),
                readJournal: (after, limit) => {
                  const page = journalPage(events, cursor, after, limit)
                  return { ...page, events: page.events.map(metadata) }
                },
              }, name, args)), { signal }).catch(() => ({ error: "Unable to read the journal" })),
          }),
        }, signal)
      }
      return kept
    }),
  })
})
