import type { Journal } from "@adeptus/core"
import { Match, Option, Schema } from "effect"
import { issuedHeader, type Receipt, type Report } from "./catalog"

type Representation = Journal.HttpObservation["representation"]
type Selection = Pick<Receipt, "target" | "policy" | "language">
const issued = Schema.decodeUnknownOption(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThan(0)))

// A proxy decision describes the body it served. A background 200 or 503
// can belong to the same attempt without being the source of that body.
const proxyBody = Match.type<string | null>().pipe(
  Match.withReturnType<Representation>(),
  Match.whenOr("HIT", "STALE", "REVALIDATED", "STALE-IF-ERROR", () => "reused"),
  Match.whenOr("MISS", "BYPASS", () => "new"),
  Match.orElse(() => "unobserved"),
)

export const evidence = (selection: Selection, before: Report, after: Report, response: Response) => {
  const { target, policy, language } = selection
  const origin = Option.getOrNull(
    Option.filter(
      Option.fromNullOr(after.receipt),
      (receipt) =>
        before.id === after.id &&
        receipt.target === target &&
        receipt.policy === policy &&
        receipt.language === language &&
        receipt.read > before.reads &&
        receipt.read <= after.reads,
    ),
  )
  const marker = issued(response.headers.get(issuedHeader))
  const representation = Match.value(response.status).pipe(
    Match.withReturnType<Representation>(),
    Match.not(200, () => "unobserved"),
    Match.when(
      () => target === "proxy",
      () => proxyBody(response.headers.get("x-orbit-proxy")),
    ),
    Match.when(
      () => origin?.status === 304,
      () => "reused",
    ),
    // A marker minted before this request proves reuse even if the
    // observation window missed a background validation.
    Match.when(
      () => Option.exists(marker, (read) => read <= before.reads),
      () => "reused",
    ),
    Match.when(
      () => Option.exists(marker, (read) => origin?.status === 200 && read === origin.read),
      () => "new",
    ),
    Match.orElse(() => "unobserved"),
  )
  return { origin, representation }
}
