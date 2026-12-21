import { Match, Option } from "effect"
import { Page } from "@adeptus/core/web"
import { Collapsible } from "@adeptus/ui/collapsible"
import type { Packet } from "./data"
import { icon } from "./graphics"
import { labHeading } from "./lab-heading"
import { CaseId, patch, probe, source, type Outcome } from "./regions"
import { Group } from "./regions/grouped"
import { Projected } from "./regions/projected"
import { regions, streaming } from "./routes"

const cases = {
  nested: ["Nested", "The mission’s ready branch creates another region. Check which stage rejects it."],
  siblings: [
    "Siblings",
    "Each resource has its own region. The page places both regions and they resolve independently.",
  ],
  owned: [
    "Stateful component",
    "The component creates the region and its own counter. Check whether the renderer can register the region.",
  ],
  projected: [
    "Projected region",
    "The page creates the region and passes it to the component as a slot. The component owns the counter.",
  ],
  grouped: [
    "Group reveal",
    "Two sibling regions share one loading indicator. CSS reveals both when they finish, even if one fails.",
  ],
} satisfies Record<CaseId, readonly [string, string]>

type Stage = "first" | "patch" | "settled"
const closed = { first: false, patch: false, settled: false } satisfies Record<Stage, boolean>

const Inspection = Page.component(
  {
    name: "RendererTest",
    state: () => ({
      open: closed,
      stages: {
        first: Collapsible.local({ id: "probe-first" }),
        patch: Collapsible.local({ id: "probe-patch" }),
        settled: Collapsible.local({ id: "probe-settled" }),
      } satisfies Record<Stage, ReturnType<typeof Collapsible.local>>,
    }),
  },
  ({ id, childFirst }: { id: CaseId; childFirst: boolean }, _, ui) => {
    const { open, stages } = ui.state.value
    const step = (stage: Stage, label: string, result: Outcome) =>
      stages[stage].render(
        {
          open: open[stage],
          onOpenChange: (next) => ui.state.update((state) => ({ ...state, open: { ...state.open, [stage]: next } })),
        },
        () =>
          Collapsible.Root(
            ui,
            stages[stage],
            { attrs: { "data-probe": stage, "data-result": result.ok ? "ok" : result.reason } },
            Collapsible.Trigger(
              ui,
              stages[stage],
              {},
              ui.el("span", {}, label),
              ui.el("strong", {}, icon(ui, result.ok ? "tick" : "warn", 14), result.ok ? "Accepted" : result.reason),
            ),
            Collapsible.Panel(
              ui,
              stages[stage],
              {},
              ui.el("pre", {}, ui.el("code", {}, result.ok ? result.html : result.reason + " · " + result.detail)),
            ),
          ),
      )
    const child = childFirst ? "Ready" : "Loading"
    const initial = probe(id, "Loading", "Loading")
    const dynamic = Option.liftPredicate(initial, (v) => v.ok).pipe(Option.map(() => patch(id, child)))
    const ready = probe(id, "Ready", "Ready")
    return ui.el(
      "section",
      { class: "card region-report" },
      ui.el("h2", {}, icon(ui, "layers"), "Renderer test"),
      ui.el("p", {}, cases[id][1]),
      ui.el(
        "div",
        { class: "steps" },
        step("first", "Initial template", initial),
        Option.match(dynamic, {
          onSome: (result) => step("patch", "Late patch", result),
          onNone: () => ui.el("p", { "data-probe": "patch", "data-result": "skipped" }, "No patch · no region created"),
        }),
        step("settled", "Template with data", ready),
      ),
      ui.el(
        "p",
        { class: "probe-hint" },
        "Expand a stage to see its output. This test renders the template in isolation with controlled states. Rejected cases never mount during navigation.",
      ),
    )
  },
)

const sensorView = (ui: Page.TemplateUI, label: string) => {
  const card = (phase: string, value: string) =>
    ui.el(
      "div",
      { "data-live-sensor": label, "data-phase": phase },
      ui.el("span", {}, label),
      ui.el("strong", {}, value),
    )
  return {
    loading: () => card("loading", "Waiting…"),
    ready: (p: Packet) => card("ready", p.reading),
    error: () => card("failed", "Sensor failure"),
  }
}

const orders = [
  ["child", "Temperature first"],
  ["parent", "Inclination first"],
  ["fault", "Temperature fault"],
] as const
export const regionsView = Page.template(regions, (page, ui) => {
  const id = page.search.example ?? "nested"
  const order = page.search.order ?? "child"
  const run = Number(page.search.run ?? "1")
  const href = (example: CaseId, sequence = order, n = run) =>
    page.href(regions, { search: { example, order: sequence, run: String(n) } })
  const next = (run % 99999999) + 1
  const primary = () => ui.stream(page.resources.mission, sensorView(ui, "Inclination"))
  const secondary = () => ui.stream(page.resources.reading, sensorView(ui, "Temperature"))
  const live = Match.value(id).pipe(
    Match.whenOr("owned", "projected", () => Projected(ui, { slot: secondary() })),
    Match.when("grouped", () => Group(ui, primary(), secondary())),
    Match.orElse(() => ui.el("div", { class: "orbit-siblings" }, primary(), secondary())),
  )
  const demo = {
    nested: "Live control · Sibling regions",
    siblings: "Live · Sibling regions",
    owned: "Live control · Projected region",
    projected: "Live · Projected region",
    grouped: "Live · Group reveal",
  }[id]
  const detail = Match.value(id).pipe(
    Match.whenOr(
      "owned",
      "projected",
      () => "Click Increment while you wait. The counter should keep its value when Temperature arrives.",
    ),
    Match.when(
      "grouped",
      () => "The group hides partial results. In DevTools, you can see each query finish independently.",
    ),
    Match.orElse(
      () => "Choose which sensor responds first or trigger a fault. Only the region receiving the result changes.",
    ),
  )
  return ui.el(
    "article",
    { class: "stream-lab", "data-case": id },
    labHeading(ui, "Regions", page.href(streaming), href(id, order, next)),
    ui.el(
      "div",
      { class: "card mode-picker case-picker" },
      ...CaseId.literals.map((example) =>
        ui.el(
          "a",
          { href: href(example), "data-router-link": example, "aria-current": example === id ? "true" : undefined },
          cases[example][0],
        ),
      ),
    ),
    ui.el(
      "div",
      { class: "region-grid" },
      ui.el(
        "div",
        { class: "experiment-column" },
        Inspection(ui, { id, childFirst: order === "child" }),
        ui.el(
          "section",
          { class: "card region-live" },
          ui.el("h2", {}, icon(ui, "waves"), demo),
          ui.el("p", {}, detail),
          ui.el(
            "div",
            { class: "reading-order" },
            ...orders.map(([value, label]) =>
              ui.el(
                "a",
                {
                  href: href(id, value, next),
                  "data-router-link": value,
                  "aria-current": value === order ? "true" : undefined,
                },
                label,
              ),
            ),
          ),
          live,
          ui.el("small", {}, "Run ", run, " · Each change in latency uses a new key."),
        ),
      ),
      ui.el(
        "section",
        { class: "card code-panel" },
        ui.el(
          "h2",
          {},
          ui.el("span", {}, icon(ui, "write", 16), "Test code"),
          ui.el("code", {}, "regions/", id, ".ts"),
        ),
        ui.el("pre", { tabindex: 0 }, ui.el("code", {}, source[id])),
      ),
    ),
  )
})
