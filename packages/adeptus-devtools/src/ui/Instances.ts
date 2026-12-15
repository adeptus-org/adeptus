import { Effect, Option, SubscriptionRef } from "effect"
import type { TemplateElement, TemplateUI } from "@adeptus/core/renderer/template"
import { Page } from "@adeptus/core/web"
import { Tree } from "@adeptus/ui"
import { instanceTree, type InstanceBranch } from "../InstanceTree"
import { drives } from "../Controls"
import { DevtoolsStore, type DevtoolsStoreShape } from "../Store"
import { isInput } from "./DomTargets"
import { svgIcon } from "./Icons"

const branchRow = (
  ui: TemplateUI,
  store: DevtoolsStoreShape,
  { node, health, children }: InstanceBranch,
): TemplateElement => {
  const tree = store.instanceTree
  const value = node.id
  const branch = children.length > 0
  const metadata = [...(node.services ?? []), ...(node.follows ?? []).map((name) => `↳ ${name}`)].join(" · ")
  const reveal = Option.fromUndefinedOr(node.handleId).pipe(Option.filter(() => drives(store.controls)))
  return Tree.Item(
    ui,
    tree,
    {
      slotProps: { value, parent: node.parent ?? null, label: node.name, branch },
      attrs: { class: "instance-node", "data-kind": node.kind },
    },
    ui.el(
      "div",
      { class: "instance-row" },
      ui.el(
        "span",
        { class: "instance-arrow" },
        ui.when(branch, () => Tree.Indicator(ui, tree, { slotProps: { value } }, svgIcon(ui, "forward", 14))),
      ),
      ui.el(
        "div",
        { class: "instance-info" },
        Tree.Label(
          ui,
          tree,
          { slotProps: { value } },
          ui.el("span", { class: "instance-kind" }, node.kind),
          ui.el("span", { class: "instance-name", title: node.name }, node.name),
        ),
        ui.when(metadata.length > 0, () => ui.el("div", { class: "instance-meta", title: metadata }, metadata)),
      ),
      ui.el(
        "div",
        {
          class: "instance-counts",
          title: "Entire branch · latest recorded load per active key and current stream states",
        },
        ui.when(health.failed > 0, () => ui.el("span", { class: "instance-fail" }, `${health.failed} failed`)),
        ui.when(health.interrupted > 0, () =>
          ui.el("span", { class: "instance-warn" }, `${health.interrupted} interrupted`),
        ),
        ui.when(health.loading > 0, () => ui.el("span", { class: "instance-warn" }, `${health.loading} loading`)),
        ui.when(health.ready > 0, () => ui.el("span", { class: "instance-ready" }, `${health.ready} ready`)),
        ui.when(health.subscriptions > 0, () => ui.el("span", {}, `${health.subscriptions} follows`)),
        ui.when(health.redraws > 0, () => ui.el("span", {}, `${health.redraws} redraws`)),
      ),
      ui.option(reveal, (id) =>
        ui.el(
          "button",
          {
            type: "button",
            class: "icon-btn",
            title: "Open in Element inspector",
            "aria-label": `Inspect ${node.name}`,
            on: {
              click: (event) => {
                event.stopPropagation()
                return store.controls.revealInstance(id)
              },
            },
          },
          svgIcon(ui, "target", 15),
        ),
      ),
    ),
    ui.when(branch, () =>
      Tree.Group(
        ui,
        tree,
        { slotProps: { value, keepMounted: true }, attrs: { class: "instance-group" } },
        ...children.map((child) => branchRow(ui, store, child)),
      ),
    ),
  )
}

export const InstancesTab = Page.component(
  {
    uses: { store: DevtoolsStore },
    follows: ({ store }) => ({
      snapshot: store.instances,
      query: store.instanceQuery,
      treeTick: store.instanceTree.tick,
    }),
  },
  (_props: {}, { store }, ui, { snapshot, query }) => {
    const roots = instanceTree(snapshot?.nodes ?? [], query)
    return ui.el(
      "div",
      { class: "instance-view" },
      ui.el(
        "div",
        { class: "instance-tools" },
        ui.el(
          "label",
          { class: "search-box" },
          svgIcon(ui, "search", 15),
          ui.el("input", {
            type: "search",
            "aria-label": "Search mounted instances",
            placeholder: "Search instances, services or follows",
            value: query,
            on: {
              input: (event) =>
                Option.match(Option.liftPredicate(event.currentTarget, isInput), {
                  onNone: () => Effect.void,
                  onSome: (input) => {
                    store.instanceTree.instance.api.expandAll()
                    return SubscriptionRef.set(store.instanceQuery, input.value)
                  },
                }),
            },
          }),
        ),
        ui.el(
          "button",
          {
            class: "btn-ghost",
            type: "button",
            "aria-label": "Refresh instances",
            on: { click: () => store.controls.requestInstances() },
          },
          svgIcon(ui, "refresh", 14),
          "Refresh",
        ),
      ),
      Option.match(Option.fromNullOr(snapshot), {
        onNone: () => ui.el("div", { class: "empty" }, "No instance snapshot. Refresh with a browser tab connected."),
        onSome: (snapshot) =>
          ui.el(
            "div",
            { class: "instance-results" },
            ui.el(
              "div",
              { class: "instance-summary" },
              ui.el("strong", {}, "Mounted instances"),
              ui.el("span", {}, `${snapshot.nodes.length} total`),
              ui.el("span", { class: "instance-screen", "data-state": snapshot.screen }, snapshot.screen ?? ""),
              ui.el("span", {}, `Snapshot · ${new Date(snapshot.at).toLocaleTimeString()}`),
            ),
            ui.when(roots.length === 0, () => ui.el("div", { class: "empty" }, "No matching instances.")),
            ui.when(roots.length > 0, () =>
              Tree.Root(
                ui,
                store.instanceTree,
                { attrs: { class: "instance-tree", "aria-label": "Mounted instances" } },
                ...roots.map((root) => branchRow(ui, store, root)),
              ),
            ),
          ),
      }),
    )
  },
)
