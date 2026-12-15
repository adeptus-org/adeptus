import { Boolean as Bool } from "effect"
import type { InstanceNode } from "./InstanceSnapshot"

interface Health {
  readonly failed: number
  readonly interrupted: number
  readonly loading: number
  readonly ready: number
  readonly subscriptions: number
  readonly redraws: number
}

export interface InstanceBranch {
  readonly node: InstanceNode
  readonly health: Health
  readonly children: ReadonlyArray<InstanceBranch>
}

const add = (a: Health, { health: b }: InstanceBranch): Health => ({
  failed: a.failed + b.failed,
  interrupted: a.interrupted + b.interrupted,
  loading: a.loading + b.loading,
  ready: a.ready + b.ready,
  subscriptions: a.subscriptions + b.subscriptions,
  redraws: a.redraws + b.redraws,
})

const byUrgency = ({ health: a }: InstanceBranch, { health: b }: InstanceBranch) =>
  b.failed - a.failed || b.interrupted - a.interrupted || b.loading - a.loading

/** Keep the path to each match and the original totals for the entire branch. */
export const instanceTree = (nodes: ReadonlyArray<InstanceNode>, query: string) => {
  const byParent = Map.groupBy(nodes, (node) => node.parent)
  const seen = new Set<string>()
  const search = query.trim().toLowerCase()
  const matches = (node: InstanceNode) =>
    [node.name, node.kind, node.id, node.state, ...(node.services ?? []), ...(node.follows ?? [])].some((text) =>
      text?.toLowerCase().includes(search),
    )

  const visit = (parent?: string): Array<InstanceBranch & { visible: boolean }> =>
    (byParent.get(parent) ?? [])
      .flatMap((node) =>
        Bool.match(seen.has(node.id), {
          onTrue: () => [],
          onFalse: () => {
            seen.add(node.id)
            const all = visit(node.id)
            const children = all.filter((child) => child.visible)
            const health = all.reduce(add, {
              failed: Number(node.state === "Failed"),
              interrupted: Number(node.state === "Interrupted"),
              loading: Number(node.state === "Loading"),
              ready: Number(node.state === "Ready"),
              subscriptions: node.follows?.length ?? 0,
              redraws: node.redraws ?? 0,
            })
            return [{ node, children, health, visible: children.length > 0 || matches(node) }]
          },
        }),
      )
      .sort(byUrgency)

  return visit().filter((branch) => branch.visible)
}
