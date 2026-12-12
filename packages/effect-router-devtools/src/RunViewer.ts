import { Boolean as Bool, Effect, Option, Schema } from "effect"
import { constVoid } from "effect/Function"
import * as Panel from "./Panel"
import { RunPage } from "./RunProtocol"

const decode = Schema.decodeUnknownOption(Schema.toCodecJson(RunPage))

/** The viewer only needs the public run ID. The producer's bearer token never enters the page. */
export const mount = Effect.fnUntraced(function* (document: Document, runId: string) {
  const panel = yield* Panel.mount(
    document,
    {
      runId,
      invalidate: constVoid,
      reload: constVoid,
      travel: constVoid,
      resume: constVoid,
    },
    { mode: "popout", open: true },
  )
  const url = new URL("runs", document.URL)
  url.searchParams.set("run", runId)
  let previous = ""
  let evicted = false
  const status = (message: string) => {
    Bool.match(previous !== message, {
      onFalse: constVoid,
      onTrue: () => panel.setRunStatus?.(message),
    })
    previous = message
  }
  const poll = Effect.tryPromise(async (signal) => {
    const res = await fetch(url, { signal, cache: "no-store" })
    return Option.match(
      Option.filter(decode(await res.json()), () => res.ok),
      {
        onNone: () => status("Waiting for run…"),
        onSome: (page) => {
          const same = page.writer === url.searchParams.get("writer")
          evicted = (same && evicted) || (page.truncated && page.cursor > page.events.length)
          url.searchParams.set("writer", page.writer)
          url.searchParams.set("cursor", String(page.cursor))
          Bool.match(page.truncated, {
            onTrue: () => panel.replaceEvents?.(page.events),
            onFalse: () => page.events.forEach((e) => panel.event(e)),
          })
          status(
            [
              `${page.cursor} received`,
              page.dropped > 0 && `${page.dropped} dropped`,
              evicted && "Earlier events evicted",
            ]
              .filter(Boolean)
              .join(" · "),
          )
        },
      },
    )
  }).pipe(Effect.catch(() => Effect.sync(() => status("Disconnected · retrying…"))))
  yield* Effect.forkScoped(Effect.forever(Effect.andThen(poll, Effect.sleep(500))))
})
