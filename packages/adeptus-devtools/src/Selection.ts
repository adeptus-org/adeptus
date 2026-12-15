import { Context, Effect, Layer, SubscriptionRef } from "effect"
import type { SegmentedControlHandle, TreeHandle } from "@adeptus/ui"
import { makeAncestorSelection } from "./AncestorSelection"
import type * as ChannelProtocol from "./ChannelProtocol"
import { makeRenderStateControls } from "./RenderStateControls"
import { DevtoolsStore } from "./Store"
import { Timeline } from "./Timeline"

type InspectionTools = NonNullable<ChannelProtocol.TabSummary["inspectionTools"]>

/**
 * What the panel inspects of the page: the element picked, the picker and x-ray
 * switches, the picked element's ancestors and the outline drawn on the page.
 *
 * @since 0.2.0
 * @category DevTools
 */
export interface SelectionShape {
  readonly picked: SubscriptionRef.SubscriptionRef<ChannelProtocol.PickedElementInfo | null>
  readonly picking: SubscriptionRef.SubscriptionRef<boolean>
  readonly xrayActive: SubscriptionRef.SubscriptionRef<boolean>
  readonly selectedAncestorId: SubscriptionRef.SubscriptionRef<string | undefined>
  readonly previewAncestorId: SubscriptionRef.SubscriptionRef<string | null>
  readonly highlightEnabled: SubscriptionRef.SubscriptionRef<boolean>
  readonly highlightStatus: SubscriptionRef.SubscriptionRef<ChannelProtocol.HighlightStatus>
  readonly ancestorTree: TreeHandle
  readonly renderStateControls: ReadonlyMap<string, SegmentedControlHandle>
  readonly hasActiveHighlight: () => boolean
  readonly setHighlightStatus: (id: string, status: ChannelProtocol.HighlightStatus) => Effect.Effect<void>
  readonly previewAncestor: (id: string | null) => Effect.Effect<void>
  readonly setHighlightEnabled: (enabled: boolean) => Effect.Effect<void>
  readonly scrollToAncestor: Effect.Effect<void>
  readonly setPicked: (info: ChannelProtocol.PickedElementInfo | null) => Effect.Effect<void>
  /** What the inspected tab reports of its picker and x-ray. */
  readonly setInspectionTools: (tools: InspectionTools) => Effect.Effect<void>
}

const setChanged = <A>(ref: SubscriptionRef.SubscriptionRef<A>, value: A) =>
  Effect.asVoid(
    Effect.when(
      SubscriptionRef.set(ref, value),
      Effect.map(SubscriptionRef.get(ref), (current) => current !== value),
    ),
  )

const make = Effect.gen(function* () {
  const store = yield* DevtoolsStore
  const { travelling } = yield* Timeline
  const picked = yield* SubscriptionRef.make<ChannelProtocol.PickedElementInfo | null>(null)
  const picking = yield* SubscriptionRef.make(false)
  const xrayActive = yield* SubscriptionRef.make(false)
  const renderStates = yield* makeRenderStateControls(store.controls)
  const { syncAncestors, ...ancestors } = yield* makeAncestorSelection({
    open: store.open,
    claimed: store.claimed,
    picking,
    travelling,
    mainTabs: store.mainTabs,
    inspectorTabs: store.inspectorTabs,
    controls: store.controls,
    mode: store.mode,
  })

  const setPicked = Effect.fnUntraced(function* (info: ChannelProtocol.PickedElementInfo | null) {
    yield* renderStates.update(info)
    yield* SubscriptionRef.set(picked, info)
    yield* SubscriptionRef.set(picking, false)
    yield* syncAncestors(info)
    if (info !== null) {
      store.mainTabs.instance.api.setValue("timeline")
      store.inspectorTabs.instance.api.setValue("element")
    } else store.inspectorTabs.instance.api.setValue("event")
  })

  const setInspectionTools = Effect.fnUntraced(function* (tools: InspectionTools) {
    yield* setChanged(picking, tools.picking)
    yield* setChanged(xrayActive, tools.xray)
  })

  return Selection.of({
    ...ancestors,
    picked,
    picking,
    xrayActive,
    renderStateControls: renderStates.handles,
    setPicked,
    setInspectionTools,
  })
})

/**
 * What a panel inspects of the page, as a service.
 *
 * @since 0.2.0
 * @category DevTools
 */
export class Selection extends Context.Service<Selection, SelectionShape>()("adeptus-devtools/Selection") {
  static readonly layer: Layer.Layer<Selection, never, DevtoolsStore | Timeline> = Layer.effect(Selection, make)
}
