import { Inspector } from "effect-router"
import type { Journal } from "effect-router"

export type FindingSeverity = "problem" | "suggestion"

export interface AdvisorFinding {
  readonly id: string
  readonly severity: FindingSeverity
  readonly title: string
  readonly detail: string
  readonly gain: string
  readonly evidence: ReadonlyArray<string>
  readonly targetSeq?: number | undefined
  readonly targetTab?: "timeline" | "cache" | "lab" | "routes" | undefined
}

/**
 * Pure semantic analyzer over the router's journal + snapshot (Screen 18: Advisor).
 * Turns raw timeline spans into actionable findings with evidence and estimated gains.
 */
export const analyzeSession = (
  events: ReadonlyArray<Journal.RouterEvent>,
  snapshot: Inspector.RouterInspectionSnapshot | null,
): ReadonlyArray<AdvisorFinding> => {
  const findings: Array<AdvisorFinding> = []
  const seen = new Set<string>()
  const add = (finding: AdvisorFinding) => {
    if (seen.has(finding.id)) return
    seen.add(finding.id)
    findings.push(finding)
  }

  // Compute active simulated delay from Chaos rules (e.g. Fast 3G +150ms, Slow 3G +800ms)
  const delayFor = (key: string): number => {
    let total = 0
    for (const rule of snapshot?.rules ?? []) {
      if (!rule.enabled || !rule.delayMillis || rule.delayMillis <= 0) continue
      if (rule.target !== "loader") continue
      if (rule.match === "*" || key.includes(rule.match)) total += rule.delayMillis
    }
    return total
  }

  // 1. Slow blocking loaders (> 120ms real, or flagged separately under Slow 3G)
  const slowLoads = events.filter(
    (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LoaderEnded" }> =>
      e._tag === "LoaderEnded" && e.outcome === "success" && e.millis >= 120,
  )
  const slowest = slowLoads.sort((a, b) => b.millis - a.millis)[0]
  if (slowest) {
    const rk = Inspector.parseReadableKey(slowest.key)
    const simulatedMs = Math.min(slowest.millis, delayFor(slowest.key))
    const realMs = Math.max(0, slowest.millis - simulatedMs)
    if (simulatedMs > 0 && realMs < 120) {
      add({
        id: `slow-load-sim:${slowest.route}:${rk.name}`,
        severity: "suggestion",
        title: `Under simulated network (+${Inspector.formatMs(simulatedMs)}), ${slowest.route} waited ${Inspector.formatMs(slowest.millis)} on ${rk.name}`,
        detail: `Real load took ${Inspector.formatMs(realMs)} (+${Inspector.formatMs(simulatedMs)} simulated). On slow mobile networks users will wait for commit unless you add a placeholder or move it to ui.stream.`,
        gain: `mobile commit ~${Inspector.formatMs(slowest.millis)} → ~8ms`,
        evidence: [`#${slowest.seq} ${rk.name}`, `${Inspector.formatMs(realMs)} real`, `+${Inspector.formatMs(simulatedMs)} simulated`],
        targetSeq: slowest.seq,
        targetTab: "timeline",
      })
    } else if (realMs >= 120) {
      add({
        id: `slow-load:${slowest.route}:${rk.name}`,
        severity: realMs >= 220 ? "problem" : "suggestion",
        title: `${slowest.route} waited ${Inspector.formatMs(realMs)} on ${rk.name}`,
        detail: "Move non-critical data into `resources` + `ui.stream`, or provide a `placeholder` so the screen commits immediately.",
        gain: `commit ~${Inspector.formatMs(realMs)} → ~8ms`,
        evidence: [`#${slowest.seq} ${rk.name} ${Inspector.formatMs(realMs)}`, slowest.route],
        targetSeq: slowest.seq,
        targetTab: "timeline",
      })
    }
  }

  // 2. Repeated dom-patch passes (>= 3 passes in recent window)
  const domPatches = events.filter(
    (e): e is Extract<Journal.RouterEvent, { readonly _tag: "RenderPhaseRecorded" }> =>
      e._tag === "RenderPhaseRecorded" && e.phase === "dom-patch",
  )
  if (domPatches.length >= 3) {
    const totalPatchMs = Math.round(domPatches.reduce((sum, e) => sum + e.millis, 0))
    const label = domPatches[domPatches.length - 1]?.label ?? "outlet"
    add({
      id: `multi-dom-patch:${label}`,
      severity: totalPatchMs >= 60 ? "problem" : "suggestion",
      title: `${domPatches.length} DOM patch passes on ${label} (${Inspector.formatMs(totalPatchMs)} total)`,
      detail: "Multiple consecutive state publishes triggered full `Outlet.draw` passes. Batching resource arrivals or skipping unchanged screen publishes avoids redundant work.",
      gain: `-${domPatches.length - 1} passes`,
      evidence: [`${domPatches.length}× dom-patch`, `${Inspector.formatMs(totalPatchMs)} total`],
      targetTab: "timeline",
    })
  }

  // 3. Hydration rejected
  const rejectedHydration = events.find(
    (e): e is Extract<Journal.RouterEvent, { readonly _tag: "HydrationDecided" }> =>
      e._tag === "HydrationDecided" && !e.adopted && e.reason !== "no-payload",
  )
  if (rejectedHydration) {
    add({
      id: `hydration-rejected:${rejectedHydration.reason}`,
      severity: "problem",
      title: `SSR hydration rejected (${rejectedHydration.reason})`,
      detail: `The client could not adopt the server HTML for ${rejectedHydration.href}. Verify session identity and payload freshness.`,
      gain: "-1 full client refetch",
      evidence: [`HydrationDecided`, rejectedHydration.reason, rejectedHydration.href],
      targetTab: "routes",
    })
  }

  // 4. Loader defects / typed failures
  const failedLoads = events.filter(
    (e): e is Extract<Journal.RouterEvent, { readonly _tag: "LoaderEnded" }> =>
      e._tag === "LoaderEnded" && e.outcome === "failure",
  )
  const lastFail = failedLoads[failedLoads.length - 1]
  if (lastFail) {
    const firstCause = lastFail.cause?.[0]
    const isDie = firstCause?.kind === "die"
    add({
      id: `loader-failure:${lastFail.route}:${lastFail.seq}`,
      severity: "problem",
      title: isDie
        ? `Unexpected defect (Die) in ${lastFail.route}`
        : `Typed loader failure in ${lastFail.route}${firstCause?.tag ? ` (${firstCause.tag})` : ""}`,
      detail: firstCause?.message ?? `Loader failed for ${lastFail.key}. Inspect the Effect Cause tree in the Event pane.`,
      gain: isDie ? "fix defect" : "handle E",
      evidence: [`#${lastFail.seq} LoaderEnded`, lastFail.route],
      targetSeq: lastFail.seq,
      targetTab: "timeline",
    })
  }

  // 5. Stale cache entries accumulating
  if (snapshot && snapshot.cache.length > 0) {
    const staleEntries = snapshot.cache.filter((c) => c.stale)
    if (staleEntries.length >= 2) {
      add({
        id: `stale-cache:${staleEntries.length}`,
        severity: "suggestion",
        title: `${staleEntries.length} cache entries are stale`,
        detail: "Next navigation reading these keys will serve stale data and trigger background refetches. Increase `staleTime` if the data rarely changes.",
        gain: `-${staleEntries.length} bg refetches`,
        evidence: staleEntries.slice(0, 3).map((c) => Inspector.parseReadableKey(c.key).name),
        targetTab: "cache",
      })
    }
  }

  return findings
}
