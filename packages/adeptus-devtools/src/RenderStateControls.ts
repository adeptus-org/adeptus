import { Array as Arr, Effect, Exit, Iterable, Option, Scope, Predicate } from "effect"
import type * as ChannelProtocol from "./ChannelProtocol"
import { SegmentedControl } from "@adeptus/ui"
import type { SegmentedControlHandle } from "@adeptus/ui"
import type { DevtoolsControls } from "./Controls"

type Override = ChannelProtocol.PickedRegionInfo["override"]

// A picked screen and each of its stream regions have independent radio groups.
// Reusing handles across a refreshed pick keeps the focused radio mounted.
export const makeRenderStateControls = Effect.fnUntraced(function* (controls: DevtoolsControls) {
  const parent = yield* Effect.scope
  const handles = new Map<string, SegmentedControlHandle>()
  const scopes = new Map<string, Scope.Closeable>()
  const overrideState = {
    screen: (handleId: string, mode: Override) => controls.command({ _tag: "OverrideScreenState", handleId, mode }),
    region: (handleId: string, mode: Override) => controls.command({ _tag: "OverrideRegionState", handleId, mode }),
  }
  const create = Effect.fnUntraced(function* (
    key: string,
    kind: keyof typeof overrideState,
    handleId: string,
    override: Override,
  ) {
    const scope = yield* Scope.fork(parent)
    const handle = yield* Scope.provide(
      SegmentedControl.make<Override>({
        id: `devtools-render-state-${handleId}`,
        defaultValue: override,
        onValueChange: (mode, details) => {
          // Server snapshots update the controls without echoing another override.
          const change = Option.filter(Option.fromNullOr(mode), () => details.reason !== "imperative")
          if (Option.isSome(change)) overrideState[kind](handleId, change.value)
        },
      }),
      scope,
    )
    scopes.set(key, scope)
    handles.set(key, handle)
  })
  const update = Effect.fnUntraced(function* (info: ChannelProtocol.PickedElementInfo | null) {
    const current = new Set<string>()
    const include = (
      kind: "screen" | "region",
      { handleId, override }: ChannelProtocol.PickedScreenInfo | ChannelProtocol.PickedRegionInfo,
    ) => {
      const key = `${kind}:${handleId}`
      current.add(key)
      return Option.match(Option.fromUndefinedOr(handles.get(key)), {
        onSome: (existing) => Effect.sync(() => existing.instance.api.setValue(override)),
        onNone: () => create(key, kind, handleId, override),
      })
    }
    const screen = info?.screen
    if (Predicate.isNotNullish(screen)) yield* include("screen", screen)
    const regions = [
      ...(info?.ancestors ?? []).flatMap((ancestor) => ancestor.regions),
      ...(info?.regions ?? []),
      ...Option.toArray(Option.fromNullishOr(info?.region)),
    ]
    for (const region of Arr.dedupeWith(regions, (a, b) => a.handleId === b.handleId)) yield* include("region", region)
    for (const [key, scope] of Iterable.filter(scopes, ([key]) => !current.has(key))) {
      handles.delete(key)
      scopes.delete(key)
      yield* Scope.close(scope, Exit.void)
    }
  })
  return { handles, update }
})
