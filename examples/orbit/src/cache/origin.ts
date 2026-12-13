import { Boolean as Bool, Match, Option } from "effect"
import { issuedHeader, policies, type Operation, type Receipt, type Report, type Sample } from "./catalog"

export type Probe = Pick<Receipt, "policy" | "language" | "target"> & { readonly attempt: Option.Option<string> }

export type Validators = { readonly tag?: string; readonly modified?: string }
export interface Reply<Status extends number = 200 | 304 | 503> {
  readonly status: Status
  readonly headers: Record<string, string>
  readonly body?: Sample
}

const utc = (time: number) => new Date(time).toUTCString()

/** If-None-Match wins over If-Modified-Since on GET. Our opaque tags contain no commas. */
const unchanged = (validators: Validators, headers: Record<string, string>, ambiguous: boolean) =>
  Option.match(Option.fromUndefinedOr(validators.tag), {
    onSome: (list) =>
      list.split(",").some((item) => item.trim() === "*" || item.trim().replace(/^W\//, "") === headers.etag),
    onNone: () =>
      !ambiguous &&
      validators.modified !== undefined &&
      Date.parse(validators.modified) >= Date.parse(headers["last-modified"]),
  })

export const createOrigin = (id: string, created: number) => {
  let report: Report = { id, version: 1, failed: false, reads: 0, receipt: null }
  // Keep independent receipts for interleaved foreground and background reads.
  // Eviction loses evidence, never assigns another request's response.
  let receipts: ReadonlyArray<{ key: string; receipt: Receipt }> = []
  const observe = (attempt: Option.Option<string>): Report => ({
    ...report,
    receipt: Option.match(attempt, {
      onNone: () => null,
      onSome: (key) => receipts.find((item) => item.key === key)?.receipt ?? null,
    }),
  })
  const start = Math.floor(created / 1000) * 1000 - 120_000
  let modified = start
  let ambiguous = false

  const command = (action: typeof Operation.Type, now: number) => {
    report = Match.value(action).pipe(
      Match.when("publish", () => {
        const second = Math.floor(now / 1000) * 1000
        // A second edit within one HTTP-date must not yield an incorrect 304.
        ambiguous = second === modified
        modified = second
        return { ...report, version: report.version + 1 }
      }),
      Match.when("fail", () => ({ ...report, failed: true })),
      Match.when("recover", () => ({ ...report, failed: false })),
      Match.exhaustive,
    )
    return report
  }

  const read = ({ policy, language, target, attempt }: Probe, validators: Validators, now: number): Reply => {
    const ordinal = report.reads + 1
    const frozen = policy === "immutable"
    const version = frozen ? 1 : report.version
    const locale = policy === "vary" ? language : "en"
    const headers: Record<string, string> = { date: utc(now) }
    const { control } = policies[policy]
    Bool.match(control.length > 0, {
      onTrue: () => {
        headers["cache-control"] = control
      },
      onFalse: () => {
        if (policy === "expires") headers.expires = utc(now + 15_000)
      },
    })
    if (policy !== "no-store") headers["last-modified"] = utc(frozen ? start : modified)
    if (policy !== "no-store" && policy !== "modified") headers.etag = `"orbit-${locale}-${version}"`
    if (policy === "vary") headers.vary = "Accept-Language"

    const reply = Match.value(report.failed).pipe(
      Match.when(true, (): Reply => ({ status: 503, headers: { "cache-control": "no-store" } })),
      Match.when(
        () => unchanged(validators, headers, !frozen && ambiguous),
        (): Reply => ({ status: 304, headers }),
      ),
      Match.orElse((): Reply => ({
        status: 200,
        // Only a fresh body gets a new marker. A 304 must preserve the one
        // cached alongside the representation it validated.
        headers: Bool.match(target === "browser", {
          onTrue: () => ({ ...headers, [issuedHeader]: String(ordinal) }),
          onFalse: () => headers,
        }),
        body: { version, station: locale === "en" ? "North station" : "Estación norte", signal: -72 + (version % 11) },
      })),
    )
    report = { ...report, reads: ordinal }
    for (const key of Option.toArray(attempt)) {
      const receipt = {
        read: ordinal,
        target,
        policy,
        language,
        status: reply.status,
        tag: validators.tag ?? "",
        modified: validators.modified ?? "",
      }
      receipts = [{ key, receipt }, ...receipts].slice(0, 30)
    }
    return reply
  }
  return { command, read, observe, report: () => report }
}
export type Origin = ReturnType<typeof createOrigin>
