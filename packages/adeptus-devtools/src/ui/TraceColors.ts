import { Match } from "effect"
import type { Journal } from "@adeptus/core"
import type { TraceSpan } from "../Trace"
import type * as Rows from "../Rows"

export const KIND_META: ReadonlyArray<{ readonly kind: Rows.Kind; readonly label: string; readonly color: string }> = [
  { kind: "navigation", label: "nav", color: "var(--k-nav)" },
  { kind: "load", label: "loads", color: "var(--k-load)" },
  { kind: "action", label: "actions", color: "var(--k-action)" },
  { kind: "cache", label: "cache", color: "var(--k-cache)" },
  { kind: "guard", label: "guards", color: "var(--k-guard)" },
  { kind: "optimistic", label: "optimistic", color: "var(--k-opt)" },
  { kind: "hydration", label: "ssr", color: "var(--k-ssr)" },
  { kind: "dom", label: "dom", color: "var(--k-dom)" },
  { kind: "scope", label: "scopes", color: "var(--text-3)" },
  { kind: "router", label: "router", color: "var(--k-router)" },
]

export const colorOf = (kind: Rows.Kind): string => KIND_META.find((m) => m.kind === kind)?.color ?? "var(--text-3)"

export const PHASE_COLOR: Record<string, string> = {
  decode: "var(--k-decode)",
  describe: "var(--k-describe)",
  template: "var(--k-template)",
  "dom-patch": "var(--k-patch)",
  "view-transition": "var(--k-transition)",
  paint: "var(--k-paint)",
}

const phaseColor = Match.type<Journal.RouterEvent | undefined>().pipe(
  Match.when(
    { _tag: "RouterPhaseRecorded", phase: (phase: string) => phase.endsWith("-queue") },
    () => "var(--k-queue)",
  ),
  Match.when({ _tag: "RenderPhaseRecorded" }, ({ phase }) => PHASE_COLOR[phase]),
  Match.orElse(() => undefined),
)

export const spanColorOf = (span: TraceSpan): string => phaseColor(span.raw[0]) ?? colorOf(span.kind)
