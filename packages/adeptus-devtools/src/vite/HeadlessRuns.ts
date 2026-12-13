import { timingSafeEqual } from "node:crypto"
import { Boolean as Bool, Match, Option, Schema } from "effect"
import { makeMetadata } from "../Metadata"
import { RunBatch } from "../RunProtocol"
import { createBridgeStore, type BridgeStore } from "./BridgeSessions"

interface Run {
  readonly writer: string
  readonly store: BridgeStore
  readonly metadata: ReturnType<typeof makeMetadata>
  dropped: number
}
const decode = Schema.decodeUnknownOption(Schema.toCodecJson(RunBatch))
export const createRuns = (token: string, maxEvents?: number) => {
  const runs = new Map<string, Run>()
  const expected = Buffer.from(`Bearer ${token}`)
  const authorized = (authorization = "") => {
    const received = Buffer.from(authorization)
    return token.trim().length > 0 && received.length === expected.length && timingSafeEqual(received, expected)
  }
  const accept = (body: unknown) =>
    Option.match(decode(body), {
      onNone: () => false,
      onSome: ({ runId, writer, events, dropped }) => {
        const current = runs.get(runId)
        const run = Option.getOrElse(
          Option.filter(Option.fromUndefinedOr(current), (r) => r.writer === writer),
          (): Run => ({ writer, store: createBridgeStore({ maxEvents }), metadata: makeMetadata(), dropped: 0 }),
        )
        for (const event of events) run.store.pushEvent(run.metadata(event))
        run.dropped += dropped
        runs.delete(runId)
        runs.set(runId, run)
        for (const oldest of Option.toArray(
          Option.filter(Option.fromUndefinedOr(runs.keys().next().value), () => runs.size > 16),
        ))
          runs.delete(oldest)
        return true
      },
    })
  const get = (params: URLSearchParams) => {
    const id = params.get("run")
    const cursor = Number(params.get("cursor") ?? 0)
    return Match.value(id).pipe(
      Match.when(null, () => ({ status: 200, body: { runs: Array.from(runs.keys()) } })),
      Match.when(
        () => !Number.isSafeInteger(cursor) || cursor < 0,
        () => ({ status: 400, body: { error: "Invalid cursor" } }),
      ),
      Match.orElse((key) =>
        Option.match(Option.fromUndefinedOr(runs.get(key)), {
          onNone: () => ({ status: 404, body: { error: "Run not found" } }),
          onSome: ({ store, writer, dropped }) => {
            const same = params.get("writer") === writer
            const page = store.readJournal(Bool.match(same, { onTrue: () => cursor, onFalse: () => 0 }))
            return { status: 200, body: { ...page, truncated: page.truncated || !same, writer, dropped } }
          },
        }),
      ),
    )
  }
  return { authorized, accept, get }
}
