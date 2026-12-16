// @vitest-environment happy-dom
// A keyed row whose inputs are the very values it was drawn with is neither drawn nor
// described again, and its DOM is left as it is: updating a tenth of a long list costs
// about a tenth of drawing it.
import { Context, Effect, Option, Schema } from "effect"
import { expect, it, onTestFinished } from "vitest"
import { Route } from "../../src"
import { renderer } from "../../src/renderer/template"
import { Page, type ReadyProps } from "../../src/web"
import { cpuMillis } from "../support/cpu"

interface Row {
  readonly id: number
  readonly label: string
}
const route = Route.define({
  id: "rows",
  load: {
    success: Schema.Array(Schema.Struct({ id: Schema.Number, label: Schema.String })),
    run: () => Effect.succeed([]),
  },
})
type Props = ReadyProps<typeof route>

const fixture = (data: ReadonlyArray<Row>) => {
  const controller = new AbortController()
  const url = new URL("https://fixture.test/")
  let update: Parameters<Props["onUpdate"]>[0] = () => {}
  const props: Props = {
    data,
    params: {},
    search: {},
    document,
    url,
    services: Context.empty(),
    signal: controller.signal,
    resources: {},
    routeId: route.id,
    dataKey: route.cacheKey({ params: {}, url }),
    under: { routeId: route.id, href: "/", params: {} },
    href: () => "/",
    onUpdate: (listener) => {
      update = listener
    },
    linkState: () => {},
    navigate: () => {},
    back: () => {},
    forward: () => {},
    urlAt: () => Option.none(),
    actionState: () => {},
    submitState: () => {},
    onPage: () => {},
    beforePage: () => {},
    retryResource: () => {},
    run: (effect) => void Effect.runFork(effect, { signal: controller.signal }),
    follow: () => {},
    store: { update: () => {}, invalidate: () => {} },
  }
  const host = document.createElement("main")
  document.body.append(host)
  onTestFinished(() => {
    controller.abort()
    host.remove()
  })
  return {
    host,
    mount: (view: Page.TemplateView<Props, unknown, unknown>) =>
      host.append(renderer.mount(view, props, Option.none())),
    redraw: (next: ReadonlyArray<Row>) => update({ ...props, data: next }),
  }
}

const rowsOf = (count: number): ReadonlyArray<Row> =>
  Array.from({ length: count }, (_, id) => ({ id, label: `Row ${id}` }))
/** Every tenth row given anew, the rest the very same objects. */
const everyTenth = (rows: ReadonlyArray<Row>, mark: string) =>
  rows.map((row) => (row.id % 10 === 0 ? { ...row, label: `${row.label} ${mark}` } : row))

const table = () => {
  let drawn = 0
  const RowView = Page.component({ uses: {} }, ({ row }: { row: Row }, _, ui) => {
    drawn++
    return ui.el(
      "tr",
      { class: "row" },
      ui.el("td", {}, String(row.id)),
      ui.el("td", {}, ui.el("a", { href: `#${row.id}` }, row.label)),
    )
  })
  const view = Page.template(route, (page, ui) =>
    ui.el("table", {}, ui.el("tbody", {}, ...page.data.map((row) => RowView(ui, { key: row.id, row })))),
  )
  return { view, drawn: () => drawn }
}

it("draws again only the rows given anew, and leaves the others' elements alone", () => {
  const rows = rowsOf(1_000)
  const page = fixture(rows)
  const { view, drawn } = table()
  page.mount(view)
  expect(drawn()).toBe(1_000)
  const before = Array.from(page.host.querySelectorAll("tr"))
  const next = everyTenth(rows, "updated")
  const writes: Array<string> = []
  const observer = new MutationObserver((records) => {
    for (const record of records) writes.push(record.type)
  })
  observer.observe(page.host, { subtree: true, childList: true, attributes: true, characterData: true })
  page.redraw(next)
  expect(drawn()).toBe(1_100)
  const after = Array.from(page.host.querySelectorAll("tr"))
  expect(after).toEqual(before)
  expect(after.map((row) => row.textContent)).toEqual(next.map((row) => `${row.id}${row.label}`))
  observer.disconnect()
})

it("keeps what a kept row's own components drew since, and draws a row given anew", async () => {
  const rows = rowsOf(3)
  const page = fixture(rows)
  const Counter = Page.component({ state: () => 0 }, (_props: {}, _services, ui) =>
    ui.el("button", { type: "button", on: { click: () => ui.state.update((n) => n + 1) } }, String(ui.state.value)),
  )
  const RowView = Page.component({ uses: {} }, ({ row }: { row: Row }, _, ui) =>
    ui.el("li", {}, ui.el("span", {}, row.label), Counter(ui, {})),
  )
  page.mount(
    Page.template(route, (p, ui) => ui.el("ul", {}, ...p.data.map((row) => RowView(ui, { key: row.id, row })))),
  )
  const buttons = () => Array.from(page.host.querySelectorAll("button"), (button) => button.textContent)
  page.host.querySelectorAll("button")[1]?.click()
  await expect.poll(buttons).toEqual(["0", "1", "0"])
  page.redraw(rows.map((row) => (row.id === 2 ? { ...row, label: "renamed" } : row)))
  expect(buttons()).toEqual(["0", "1", "0"])
  expect(Array.from(page.host.querySelectorAll("span"), (span) => span.textContent)).toEqual([
    "Row 0",
    "Row 1",
    "renamed",
  ])
})

it("updates a tenth of a thousand rows in well under the time it takes to draw them all", { timeout: 60_000 }, () => {
  const rows = rowsOf(1_000)
  const timedRedraw = (next: ReadonlyArray<Row>, page: ReturnType<typeof fixture>) => cpuMillis(() => page.redraw(next))
  const runs = Array.from({ length: 5 }, (_, run) => {
    const page = fixture(rows)
    const { view } = table()
    page.mount(view)
    // Every row given anew: what a list whose inputs all changed costs.
    const all = timedRedraw(
      rows.map((row) => ({ ...row, label: `${row.label} all ${run}` })),
      page,
    )
    const first = rows.map((row) => ({ ...row }))
    page.redraw(first)
    const tenth = timedRedraw(everyTenth(first, `tenth ${run}`), page)
    return { all, tenth }
  })
  const fastest = (pick: (run: { all: number; tenth: number }) => number) => Math.min(...runs.map(pick))
  // A tenth of the rows: about a tenth of the work. Unchanged rows cost almost nothing.
  expect(fastest((run) => run.tenth)).toBeLessThan(fastest((run) => run.all) / 3)
})
