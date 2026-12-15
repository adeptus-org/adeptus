import { Boolean as Bool, type Clock, Result } from "effect"
import type { RouterEvent } from "../../core/journal/Event"
import { operationOf } from "../../core/journal/OperationEnvelope"
import type { RouterJournal } from "../../core/journal/Journal"
import type { State } from "../../core/router/screen/State"

type Phase = Extract<RouterEvent, { readonly _tag: "RenderPhaseRecorded" }>
export type Work = NonNullable<Phase["plan"]>
type WorkCounts = Required<Pick<Phase, "patches" | "listenerChanges" | "refChanges">>

export interface OutletMetrics {
  readonly workCounts?: () => WorkCounts
  readonly cause?: (state: State) => string
}

/** Count synchronous work for this outlet only. A journal without the template
 * inspector can still time custom views and observe their DOM writes. */
export const recording = (outlet: HTMLElement, journal: RouterJournal, clock: Clock.Clock, metrics?: OutletMetrics) => {
  const Observer = outlet.ownerDocument.defaultView?.MutationObserver
  const observer = Observer && new Observer(() => {})
  const now = Bool.match(typeof performance === "undefined", {
    onTrue: () => () => clock.currentTimeMillisUnsafe(),
    onFalse: () => () => performance.now(),
  })
  return <S extends State>(
    state: S,
    draw: (state: S) => Result.Result<Work, unknown>,
  ): Result.Result<Work, unknown> => {
    const before = metrics?.workCounts?.()
    observer?.observe(outlet, { subtree: true, childList: true, attributes: true, characterData: true })
    try {
      const start = now()
      const drawn = draw(state)
      // A drawing that failed is the commit's to tell: nothing of it is recorded.
      if (Result.isFailure(drawn)) return drawn
      const plan = drawn.success
      const millis = Math.max(0, Math.round((now() - start) * 10) / 10)
      const navigation = Bool.match(plan === "watch" || plan === "keep", {
        onTrue: () => state.origin?.id ?? state.pending?.id ?? state.navigation,
        onFalse: () => state.navigation,
      })
      const after = metrics?.workCounts?.()
      const at = clock.currentTimeMillisUnsafe()
      journal.record({
        _tag: "RenderPhaseRecorded",
        seq: 0,
        ...operationOf(state),
        at,
        phase: "dom-patch",
        label: state.screen.routeId ?? state.screen._tag,
        millis,
        plan,
        ...(metrics?.cause && { cause: metrics.cause(state) }),
        screenId: state.screen.screenId,
        ...(navigation !== undefined && { navigation }),
        ...(before &&
          after && {
            patches: after.patches - before.patches,
            listenerChanges: after.listenerChanges - before.listenerChanges,
            refChanges: after.refChanges - before.refChanges,
          }),
        ...(observer && { mutations: observer.takeRecords().length }),
        origin: "client",
      })
      return drawn
    } finally {
      observer?.disconnect()
    }
  }
}
