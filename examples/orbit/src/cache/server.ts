import { Clock, Effect, Layer, Match, Option, Schema } from "effect"
import { HttpRouter, HttpServerResponse as Response } from "effect/http"
import { Id, Operation, Policy, ProxyMode, Target, attemptHeader, prefix, type Report } from "./catalog"
import { createOrigin, type Probe } from "./origin"
import { createProxy, type ProxyReply } from "./proxy"

const session = (now: number) => {
  const origin = createOrigin(crypto.randomUUID(), now)
  return { origin, proxy: createProxy(origin) }
}
const attempt = Schema.decodeUnknownOption(Id)
const uncached = { "cache-control": "no-store" }
const summary = (report: Report) => Response.jsonUnsafe(report, { headers: uncached })
const missing = () => Response.empty({ status: 404, headers: uncached })
const response = ({ status, headers, body }: ProxyReply) =>
  Option.match(Option.fromUndefinedOr(body), {
    onNone: () => Response.empty({ status, headers }),
    onSome: (sample) => Response.jsonUnsafe(sample, { status, headers }),
  })

/** Each experiment owns a finite number of representations. The server
 * holds at most 128 experiments. A new session also changes the browser URL. */
export const cacheRoutes = () => {
  const sessions = new Map<string, ReturnType<typeof session>>()
  const withSession = (id: string, run: (current: ReturnType<typeof session>) => Response.HttpServerResponse) =>
    Option.match(Option.fromUndefinedOr(sessions.get(id)), { onNone: missing, onSome: run })
  return Layer.mergeAll(
    HttpRouter.add(
      "POST",
      prefix,
      Effect.map(Clock.currentTimeMillis, (now) => {
        const current = session(now)
        const report = current.origin.report()
        const oldest = sessions.keys().next()
        if (sessions.size >= 128 && !oldest.done) sessions.delete(oldest.value)
        sessions.set(report.id, current)
        return summary(report)
      }),
    ),
    HttpRouter.add("GET", `${prefix}/:id`, (req) =>
      HttpRouter.schemaPathParams(Schema.Struct({ id: Id })).pipe(
        Effect.match({
          onFailure: missing,
          onSuccess: ({ id }) =>
            withSession(id, ({ origin }) => summary(origin.observe(attempt(req.headers[attemptHeader])))),
        }),
      ),
    ),
    HttpRouter.add(
      "POST",
      `${prefix}/:id/:op`,
      Effect.gen(function* () {
        const { id, op } = yield* HttpRouter.schemaPathParams(Schema.Struct({ id: Id, op: Operation }))
        const now = yield* Clock.currentTimeMillis
        return withSession(id, ({ origin }) => summary(origin.command(op, now)))
      }).pipe(Effect.catch(() => Effect.succeed(missing()))),
    ),
    HttpRouter.add("GET", `${prefix}/:id/:target/:policy`, (req) =>
      Effect.gen(function* () {
        const { id, target, policy } = yield* HttpRouter.schemaPathParams(
          Schema.Struct({ id: Id, target: Target, policy: Policy }),
        )
        const now = yield* Clock.currentTimeMillis
        const probe: Probe = {
          target,
          policy,
          attempt: attempt(req.headers[attemptHeader]),
          language: Match.value(req.headers["accept-language"]).pipe(
            Match.withReturnType<Probe["language"]>(),
            Match.when(
              (value) => value?.startsWith("en") === true,
              () => "en",
            ),
            Match.orElse(() => "es"),
          ),
        }
        const directive = Option.getOrElse(
          Schema.decodeUnknownOption(ProxyMode)(req.headers["cache-control"]),
          () => "default" as const,
        )
        return withSession(id, ({ origin, proxy }) =>
          response(
            Match.value(target).pipe(
              Match.when("proxy", () => proxy(probe, now, directive)),
              Match.when("browser", () =>
                origin.read(
                  probe,
                  {
                    tag: req.headers["if-none-match"],
                    modified: req.headers["if-modified-since"],
                  },
                  now,
                ),
              ),
              Match.exhaustive,
            ),
          ),
        )
      }).pipe(Effect.catch(() => Effect.succeed(missing()))),
    ),
  )
}
