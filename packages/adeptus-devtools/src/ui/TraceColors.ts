import { Match } from "effect"
import type { Journal } from "@adeptus/core"
import type { TraceSpan } from "../Trace"
import type * as Rows from "../Rows"

export const KIND_META: Record<Rows.Kind, { readonly label: string; readonly color: string }> = {
  navigation: { label: "nav", color: "var(--k-nav)" },
  load: { label: "loads", color: "var(--k-load)" },
  action: { label: "actions", color: "var(--k-action)" },
  cache: { label: "cache", color: "var(--k-cache)" },
  guard: { label: "guards", color: "var(--k-guard)" },
  optimistic: { label: "optimistic", color: "var(--k-opt)" },
  hydration: { label: "ssr", color: "var(--k-ssr)" },
  dom: { label: "dom", color: "var(--k-dom)" },
  scope: { label: "scopes", color: "var(--text-3)" },
  router: { label: "router", color: "var(--k-router)" },
  transport: { label: "live", color: "var(--k-live)" },
}

export const colorOf = (kind: Rows.Kind): string => KIND_META[kind].color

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
