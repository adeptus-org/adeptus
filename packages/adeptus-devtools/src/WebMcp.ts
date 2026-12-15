/**
 * WebMCP: the read-only trace queries a page registers with a browser's model
 * context, for agents that run in the browser.
 *
 * @since 0.1.0
 * @category DevTools
 */

import { Boolean as Bool, Effect, Option, Predicate, Record, Schema, type Scope } from "effect"
import { constVoid } from "effect/Function"
import { Journal } from "@adeptus/core"
import { journalPage } from "./JournalPage"
import { makeMetadata, withoutActionFields } from "./Metadata"
import { readQuery, readTools } from "./Queries"

/**
 * A tool as WebMCP registers it: its name, description, input schema, hints and how
 * it runs.
 *
 * @since 0.1.0
 * @category DevTools
 */
export interface Tool {
  readonly name: string
  readonly description: string
  /** A JSON Schema with an object root, generated from the query's own Schema. */
  readonly inputSchema: { readonly [key: string]: unknown }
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
  Option.match(
    Option.liftPredicate(host, (host) => Predicate.hasProperty(host, "modelContext")),
    {
      onNone: () => undefined,
      onSome: (host) => host.modelContext,
    },
  ),
)
const detect = (host: unknown) => Option.filter(modelContext(host), isModelContext)

const register = (context: ModelContext, tool: Tool, signal: AbortSignal) => {
  // Legacy navigator.modelContext uses explicit removal. Never unregister a
  // tool owned by another layer after a name collision or failed registration.
  const remove = Option.liftThrowable(() => {
    void Promise.resolve(context.unregisterTool?.(tool.name)).catch(constVoid)
  })
  const registered = () =>
    Bool.match(signal.aborted, {
      onTrue: remove,
      onFalse: () => signal.addEventListener("abort", remove, { once: true }),
    })
  const attempt = Option.liftThrowable(() => context.registerTool(tool, { signal }))
  const pending = attempt()
  if (Option.isNone(pending)) return
  if (pending.value === undefined) registered()
  else void Promise.resolve(pending.value).then(registered, constVoid)
}

/** Create a bounded journal with read-only WebMCP queries scoped to its document.
 * Unsupported browsers use the ordinary journal. Only a query reads retained events.
 *
 * The tools are unregistered when the scope closes. Recorded events lose their action
 * fields, and the tools answer with local aliases instead of cache keys and operation ids.
 *
 * @since 0.1.0
 * @category DevTools
 */
export const makeJournal = (
  document: Document,
  options?: { readonly size?: number },
): Effect.Effect<Journal.Kept, never, Scope.Scope> =>
  Effect.gen(function* () {
    const storage = yield* Journal.make(options)
    let cursor = 0
    const kept: Journal.Kept = {
      ...storage,
      record: (event) => {
        storage.record(withoutActionFields(event))
        cursor++
      },
    }
    const available = Option.orElse(detect(document), () => detect(document.defaultView?.navigator))
    return yield* Option.match(available, {
      onNone: () => Effect.succeed(kept),
      onSome: (context) =>
        Effect.gen(function* () {
          const controller = yield* Effect.acquireRelease(
            Effect.sync(() => new (document.defaultView?.AbortController ?? AbortController)()),
            (controller) => Effect.sync(() => controller.abort()),
          )
          const { signal } = controller
          const metadata = makeMetadata()
          for (const [name, { description, parameters }] of Record.toEntries(readTools)) {
            register(
              context,
              {
                name,
                description,
                inputSchema: {
                  type: "object",
                  ...Schema.toJsonSchemaDocument(parameters).schema,
                  additionalProperties: false,
                },
                annotations: { readOnlyHint: true, debugging: true, untrustedContentHint: true },
                execute: (args = {}) =>
                  Bool.match(signal.aborted, {
                    onTrue: () => Promise.resolve({ error: "DevTools session closed" }),
                    onFalse: () =>
                      Effect.runPromise(
                        Effect.map(kept.events, (events) =>
                          readQuery(
                            {
                              getEvents: () => events.map(metadata),
                              readJournal: (after, limit) => {
                                const page = journalPage(events, cursor, after, limit)
                                return { ...page, events: page.events.map(metadata) }
                              },
                            },
                            name,
                            args,
                          ),
                        ),
                        { signal },
                      ).catch(() => ({ error: "Unable to read the journal" })),
                  }),
              },
              signal,
            )
          }
          return kept
        }),
    })
  })
