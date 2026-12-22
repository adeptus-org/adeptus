import { randomUUID } from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"
import { Clock, Effect, Match } from "effect"
import { refusal } from "./LocalAccess"

const matches = (pattern: string, path: string) => {
  if (pattern === "*") return true
  const parts = pattern.split("/")
  const actual = path.split("/")
  return (
    parts.length === actual.length &&
    parts.every((part, i) => (part.startsWith(":") ? !!actual[i] : part === actual[i]))
  )
}

export interface Rule {
  readonly id: string
  readonly match: string
  readonly hold: boolean
  readonly delay: number
  readonly fail: boolean
}

/** One Vite socket's streams. A retry carries the same per-EventSource key, even
 * when another connection opens on the same path before the browser retries. */
export const streamChaos = (id: string) => {
  const rules = new Map<string, Rule>()
  const active = new Map<ServerResponse, { path: string; key: string }>()
  const retries = new Map<string, number>()
  const held = new Map<() => void, { id: string; match: string; ruleId: string; startedAt: number }>()
  const delayed = new Set<() => void>()
  const clear = () => {
    rules.clear()
    retries.clear()
  }
  const release = () => {
    for (const resume of held.keys()) resume()
  }
  const drop = (pattern: string, status: number | undefined) => {
    let dropped = 0
    for (const [response, { path, key }] of active) {
      if (!matches(pattern, path) || !response.headersSent || response.writableEnded || response.destroyed) continue
      if (status !== undefined) retries.set(key, status)
      active.delete(response)
      response.destroy()
      dropped++
    }
    return dropped
  }
  const open = (key: string, path: string, response: ServerResponse, next: () => void) => {
    const rule = Array.from(rules.values()).findLast((rule) => matches(rule.match, path))
    const status = retries.get(key) ?? (rule?.fail ? 502 : undefined)
    retries.delete(key)
    const resume = () => {
      held.delete(resume)
      delayed.delete(resume)
      clearTimeout(timer)
      if (response.destroyed) return
      if (status !== undefined) {
        response.writeHead(status, { "cache-control": "no-store" }).end()
        return
      }
      active.set(response, { path, key })
      next()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    response.once("close", () => {
      clearTimeout(timer)
      held.delete(resume)
      delayed.delete(resume)
      active.delete(response)
    })
    return Match.value(rule).pipe(
      Match.when({ hold: true }, ({ id, match }) => {
        held.set(resume, { id: randomUUID(), match, ruleId: id, startedAt: Effect.runSync(Clock.currentTimeMillis) })
      }),
      Match.when({ delay: (ms: number) => ms > 0 }, ({ delay }) => {
        delayed.add(resume)
        timer = setTimeout(resume, delay)
      }),
      Match.orElse(resume),
    )
  }
  return {
    id,
    open,
    drop,
    clear,
    release,
    // Report the supplied pattern, never the resolved path or retry token.
    snapshot: () => ({
      rules: Array.from(rules.values(), ({ id, match, delay, fail, hold }) => ({
        id,
        match,
        target: "sse",
        enabled: true,
        ...(delay && { delayMillis: delay }),
        ...(fail && { fail: "HTTP 502" }),
        ...(hold && { hold }),
      })),
      held: Array.from(held.values(), (call) => ({ ...call, target: "sse" })),
    }),
    set: (rule: Rule) => {
      rules.set(rule.match, rule)
    },
    dispose: () => {
      clear()
      release()
      for (const resume of delayed) resume()
      active.clear()
    },
  }
}

export type Streams = ReturnType<typeof streamChaos>

export const interceptStream = (
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  next: () => void,
  find: (id: string) => Streams | undefined,
) => {
  const raw = incoming.url ?? ""
  const marker = /[?&]__adeptus_sse=([a-f0-9-]{36})\.([a-f0-9-]{36})$/.exec(raw)
  if (!marker || incoming.method !== "GET" || incoming.headers.accept !== "text/event-stream") return next()
  incoming.url = raw.slice(0, marker.index)
  const [, id, key] = marker
  const streams = id && find(id)
  if (!streams || !key || refusal(incoming) !== null) return next()
  streams.open(key, new URL(incoming.url, "http://localhost").pathname, outgoing, next)
}
