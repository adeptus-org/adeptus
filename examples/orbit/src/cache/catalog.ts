import { Schema } from "effect"

export const Policy = Schema.Literals([
  "public",
  "private",
  "no-cache",
  "no-store",
  "s-maxage",
  "must-revalidate",
  "proxy-revalidate",
  "stale-while-revalidate",
  "stale-if-error",
  "immutable",
  "vary",
  "modified",
  "expires",
  "heuristic",
  "must-understand",
])
export type Policy = typeof Policy.Type

/** Shared by the policy picker and the origin so the two cannot drift. */
export const policies = {
  public: {
    label: "Public",
    control: "public, max-age=20, no-transform",
    hint: "Send two requests. For 20 seconds, the cache can reuse the same response even if you publish a new version.",
  },
  private: {
    label: "Private",
    control: "private, max-age=20",
    hint: "Compare two reads on each target. The browser can reuse the sample for 20 seconds. The proxy must contact the origin again.",
  },
  "no-cache": {
    label: "No-cache",
    control: "no-cache",
    hint: "Repeat the request to validate the ETag. If the origin returns 304, the cache serves the stored body with status 200.",
  },
  "no-store": {
    label: "No-store",
    control: "no-store",
    hint: "Each read needs a new response. The origin sends no validators for this sample.",
  },
  "s-maxage": {
    label: "S-maxage",
    control: "public, max-age=0, s-maxage=30",
    hint: "The browser revalidates immediately. The proxy can serve its copy for 30 seconds. Publish a change and compare versions.",
  },
  "must-revalidate": {
    label: "Must-revalidate",
    control: "max-age=0, must-revalidate",
    hint: "The sample expires immediately. Simulate a failure and read again to see whether the cache requires validation.",
  },
  "proxy-revalidate": {
    label: "Proxy-revalidate",
    control: "public, max-age=0, proxy-revalidate",
    hint: "The proxy must validate stale copies. Simulate a failure on each target.",
  },
  "stale-while-revalidate": {
    label: "Stale-while-revalidate",
    control: "public, max-age=1, stale-while-revalidate=30",
    hint: "Read, publish a change, then wait 2 seconds. The proxy serves its previous copy while refreshing it in the background. Browser support varies.",
  },
  "stale-if-error": {
    label: "Stale-if-error",
    control: "public, max-age=1, stale-if-error=30",
    hint: "Read, wait 2 seconds, then trigger a failure. If the origin returns 503, the proxy can reuse the sample for another 30 seconds.",
  },
  immutable: {
    label: "Immutable",
    control: "public, max-age=60, immutable",
    hint: "This URL always returns the original v1 snapshot. Publishing a change updates the other resources and preserves this reference image.",
  },
  vary: {
    label: "Vary",
    control: "public, max-age=30",
    hint: "Switch between EN and ES. The same URL stores two independent representations based on the Accept-Language header.",
  },
  modified: {
    label: "Last-Modified",
    control: "no-cache",
    hint: "This sample uses the date as its only validator. Read twice, then publish a new version to see what changes.",
  },
  expires: {
    label: "Expires",
    control: "",
    hint: "The origin sets an expiration date 15 seconds ahead. Try a read before and after it expires.",
  },
  heuristic: {
    label: "Heuristic",
    control: "",
    hint: "The initial sample is two minutes old and has no explicit expiration date. The proxy calculates a 12-second freshness window. Each browser sets its own.",
  },
  "must-understand": {
    label: "Must-understand",
    control: "must-understand, no-store",
    hint: "Only a cache that understands the rules for this HTTP status can ignore no-store. The lab proxy honors the restriction.",
  },
} satisfies Record<Policy, { label: string; control: string; hint: string }>

export const Language = Schema.Literals(["en", "es"])
export const Target = Schema.Literals(["browser", "proxy"])
export const Mode = Schema.Literals(["default", "no-cache", "no-store", "reload", "force-cache", "only-if-cached"])
export const ProxyMode = Schema.Literals([
  "default",
  "min-fresh=30",
  "max-age=0",
  "max-stale=60",
  "no-cache",
  "no-store",
  "only-if-cached",
])
export const Operation = Schema.Literals(["publish", "fail", "recover"])
export const Id = Schema.String.check(Schema.isUUID())
export const Sample = Schema.Struct({
  version: Schema.Int,
  station: Schema.String,
  signal: Schema.Int,
})
export type Sample = typeof Sample.Type

// The attempt token travels only in request headers, never in URLs, Vary,
// stored representations or the model. A receipt is scoped to its experiment.
export const attemptHeader = "x-orbit-attempt"
export const issuedHeader = "x-orbit-issued"
export const Receipt = Schema.Struct({
  read: Schema.Natural,
  target: Target,
  policy: Policy,
  language: Language,
  status: Schema.Literals([200, 304, 503]),
  tag: Schema.String,
  modified: Schema.String,
})
export type Receipt = typeof Receipt.Type
export const Report = Schema.Struct({
  id: Id,
  version: Schema.Int,
  failed: Schema.Boolean,
  reads: Schema.Natural,
  receipt: Schema.NullOr(Receipt),
})
export type Report = typeof Report.Type

export const prefix = "/lab-api/cache"
