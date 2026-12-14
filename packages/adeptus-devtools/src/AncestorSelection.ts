import { Boolean as Bool, Effect, Option, Predicate, Stream, SubscriptionRef } from "effect"
import { constVoid } from "effect/Function"
import { Tree } from "@adeptus/ui"
import type { HighlightRequest, HighlightStatus, PickedElementInfo } from "./ChannelProtocol"
import type { TabsHandle } from "@adeptus/ui"
import type { DevtoolsControls } from "./Controls"

/** What decides whether the page shows an outline, and where to ask for it. */
interface Host {
  readonly open: SubscriptionRef.SubscriptionRef<boolean>
  readonly claimed: SubscriptionRef.SubscriptionRef<boolean>
  readonly picking: SubscriptionRef.SubscriptionRef<boolean>
  readonly travelling: SubscriptionRef.SubscriptionRef<number | undefined>
  readonly mainTabs: TabsHandle
  readonly inspectorTabs: TabsHandle
  readonly controls: DevtoolsControls
  readonly mode: "docked" | "popout"
}

const setChanged = <A>(ref: SubscriptionRef.SubscriptionRef<A>, value: A) =>
  Effect.when(SubscriptionRef.set(ref, value), Effect.map(SubscriptionRef.get(ref), current => current !== value)).pipe(Effect.asVoid)

/** The pinned mount owns the inspector. Keyboard focus and hover only move the outline. */
export const makeAncestorSelection = Effect.fnUntraced(function*(host: Host) {
  const selectedAncestorId = yield* SubscriptionRef.make<string | undefined>(undefined)
  const previewAncestorId = yield* SubscriptionRef.make<string | null>(null)
  const highlightEnabled = yield* SubscriptionRef.make(true)
  const highlightStatus = yield* SubscriptionRef.make<HighlightStatus>("visible")

  const previewAncestor = (id: string | null) => setChanged(previewAncestorId,
    Option.getOrNull(Option.filter(Option.fromNullOr(id), key => key !== SubscriptionRef.getUnsafe(selectedAncestorId))))
  const setHighlightEnabled = (enabled: boolean) =>
    Effect.andThen(previewAncestor(null), setChanged(highlightEnabled, enabled))

  const ancestorTree = yield* Tree.make({ id: "devtools-ancestor-tree",
    mode: "single",
    activation: "manual",
    expandOnPress: false,
    // A fixed chain of ancestors has no collapsible subtrees.
    onExpandedChange: (_, change) => Bool.match(change.reason === "imperative", {
      onTrue: constVoid, onFalse: () => change.cancel(),
    }),
    onValueChange: (value, change) => {
      const id = Option.getOrUndefined(Option.liftPredicate(value, Predicate.isString))
      Bool.match(change.reason === "imperative", {
        onTrue: () => Effect.runSync(setChanged(selectedAncestorId, id)),
        onFalse: () => {
          Bool.match(id === undefined, { onTrue: () => change.cancel(), onFalse: constVoid })
          Effect.runSync(Effect.andThen(
            setChanged(selectedAncestorId, id ?? SubscriptionRef.getUnsafe(selectedAncestorId)),
            setHighlightEnabled(true),
          ))
        },
      })
    },
    // Activating a row that's already selected may not produce a value change.
    onAction: () => Effect.runSync(setHighlightEnabled(true)),
  })

  const syncAncestors = Effect.fnUntraced(function*(info: PickedElementInfo | null) {
    const chain = info?.ancestors ?? []
    const preferred = info?.focusId ?? (yield* SubscriptionRef.get(selectedAncestorId))
    const id = chain.find(node => node.id === preferred)?.id ?? chain.at(-1)?.id
    yield* previewAncestor(null)
    yield* Effect.when(setHighlightEnabled(true), Effect.succeed(info?.focusId !== undefined || info === null))
    ancestorTree.instance.api.setExpanded(chain.slice(0, -1).map(node => node.id))
    ancestorTree.instance.api.setValue(id ?? null)
  })

  const current = SubscriptionRef.getUnsafe
  const active = () => current(host.open) && !current(host.claimed) && !current(host.picking)
    && current(host.travelling) === undefined && host.mainTabs.instance.api.getValue() === "timeline"
    && (host.mode === "docked" || host.inspectorTabs.instance.api.getValue() === "element")
    && current(highlightEnabled)
  const target = () => Option.filter(
    Option.fromUndefinedOr(current(previewAncestorId) ?? current(selectedAncestorId)),
    active,
  )
  const hasActiveHighlight = () => Option.isSome(target())
  const setHighlightStatus = (id: string, status: HighlightStatus) =>
    Effect.when(setChanged(highlightStatus, status), Effect.sync(() => Option.contains(target(), id))).pipe(Effect.asVoid)

  // Recompute from the settled state instead of sending each intermediate change
  // (e.g. moving a preview to the selection updates several refs in one turn).
  const send = (request: HighlightRequest) => host.controls.highlightAncestor(request)
  const observe = <A>(ref: SubscriptionRef.SubscriptionRef<A>) => SubscriptionRef.changes(ref).pipe(Stream.map(constVoid))
  const changes = Stream.mergeAll([
    observe(selectedAncestorId), observe(previewAncestorId), observe(highlightEnabled),
    observe(host.open), observe(host.claimed), observe(host.picking), observe(host.travelling),
    observe(host.mainTabs.tick), observe(host.inspectorTabs.tick),
  ], { concurrency: "unbounded" })
  const next = () => Option.getOrNull(Option.map(target(), handleId =>
    ({ handleId, preview: current(previewAncestorId) !== null })))
  const publish = Effect.fnUntraced(function*(selection: ReturnType<typeof next>) {
    yield* setChanged(highlightStatus, "visible")
    Option.match(Option.fromNullOr(selection), {
      onNone: () => send({ _tag: "Clear" }),
      onSome: target => send({ _tag: "Show", ...target }),
    })
  })
  yield* changes.pipe(
    Stream.map(next),
    Stream.changesWith((a, b) => a?.handleId === b?.handleId && a?.preview === b?.preview),
    Stream.dropWhile(Predicate.isNull),
    Stream.runForEach(publish),
    Effect.forkScoped,
  )

  const scrollToAncestor = Effect.sync(() => Option.match(target(), {
    onNone: constVoid,
    onSome: handleId => send({ _tag: "ScrollIntoView", handleId }),
  }))
  return {
    ancestorTree, selectedAncestorId, syncAncestors, previewAncestorId, highlightEnabled,
    highlightStatus, setHighlightStatus, hasActiveHighlight, previewAncestor, setHighlightEnabled, scrollToAncestor,
  }
})
