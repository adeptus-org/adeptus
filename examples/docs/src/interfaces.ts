import type { Article } from "./article-model"

export const interfaces: ReadonlyArray<Article> = [
  {
    slug: "components",
    title: "Components and state",
    summary: "Build a voting board, reverse its rows, and keep each vote with the right project.",
    group: "User interface",
    sections: [
      {
        id: "local-state",
        title: "Give each row a counter",
        body: "Start with the Quick start project. Keep its HTML and client entry. Add this file next to `src/app.ts`. Define the component once at module scope so each draw refers to the same definition. Each mounted copy gets its own count.\n\n`state.value` is a snapshot for this draw. Return an Effect from an event handler and Adeptus runs it. Use `state.update` to work from the latest value, or `state.set` to replace it. Keep the initializer deterministic because the server and browser each run it.",
        file: "src/vote.ts",
        code: `import { Page } from "@adeptus/core/web"

export const Vote = Page.component(
  { name: "Vote", state: () => 0 },
  ({ title }: { title: string }, _, { el, state }) =>
    el("li", {},
      el("button", {
        type: "button",
        on: { click: () => state.update(n => n + 1) },
      }, "Vote for ", title, " (", state.value, ")"),
      el("button", {
        type: "button",
        on: { click: () => state.set(0) },
      }, "Reset ", title),
    ),
)`,
      },
      {
        id: "keyed-list",
        title: "Keep votes when the order changes",
        body: "The board owns the sort order. Each `Vote` owns a count. Pass the current template’s `ui` as the first argument when drawing a component. By default Adeptus matches siblings by definition and position. A stable `key` lets a row move within its parent. Use a unique ID among siblings.\n\nThe renderer consumes `key`. Pass the ID separately if the component needs it. Changing a key creates a fresh mount, and removing the row discards its state.",
        file: "src/board.ts",
        code: `import { Page } from "@adeptus/core/web"
import { Vote } from "./vote"

type Project = { id: string, title: string }

export const Board = Page.component(
  { name: "Board", state: () => false },
  ({ projects }: { projects: readonly Project[] }, _, ui) => {
    const rows = ui.state.value ? [...projects].reverse() : projects
    return ui.el("div", {},
      ui.el("button", {
        type: "button",
        on: { click: () => ui.state.update(reversed => !reversed) },
      }, "Reverse order"),
      ui.el("ol", {}, ...rows.map(row =>
        Vote(ui, { key: row.id, title: row.title })
      )),
    )
  },
)`,
      },
      {
        id: "page-template",
        subsection: true,
        title: "Connect the board to route data",
        body: "Replace `src/app.ts` with this module. `Page.template` gives the ready view a typed `page.data`. The template and its components return a tree of elements. Use `ui.el(tag, attributes, ...children)` for HTML, `ui.svg` for SVG, and `ui.when(condition, draw)` for conditional children.",
        file: "src/app.ts",
        code: `import { Effect } from "effect"
import { Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { Board } from "./board"

const home = Route.define({
  id: "home",
  load: () => Effect.succeed([
    { id: "a", title: "Atlas" },
    { id: "b", title: "Beacon" },
  ]),
})
const tree = Route.tree([{ path: "/", route: home }])
class Site extends Router.Service<Site>()("votes/Site", tree) {}

const ready = Page.template(home, (page, ui) =>
  ui.el("section", {},
    ui.el("h1", {}, "Project votes"),
    Board(ui, { projects: page.data }),
  )
)

export const app = WebRouter.define({
  router: Site,
  pages: { home: { views: { ready } } },
})`,
      },
      {
        id: "verify-state",
        subsection: true,
        title: "Check which state survives",
        body: "Run `npm run dev`. Vote twice for Atlas, then choose Reverse order. Atlas moves to second place with two votes. Beacon still has zero. Reset Atlas to change only its count.\n\nReloading starts a new board. Use local state for temporary interaction, a route’s search fields for shareable selections, and an action for votes that must reach a server.",
      },
      {
        id: "browser-refs",
        title: "Attach browser behavior with a ref",
        body: 'For code that needs a real element, declare a `Page.ref` outside the draw function. In `src/board.ts`, import `watchWidth` from `./width` and change the wrapper to `ui.el("div", { ref: watchWidth() }, …)`. Resize the window and inspect the wrapper’s `data-narrow` attribute.\n\nRefs only run in the browser. The element’s scope releases the observer on removal. To restart the behavior when an input changes, use the second type parameter of `Page.ref` to declare a capture and pass that input to the binding.',
        file: "src/width.ts",
        code: `import { Effect } from "effect"
import { Page } from "@adeptus/core/web"

export const watchWidth = Page.ref<HTMLDivElement>()(element =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const observer = new ResizeObserver(([entry]) => {
        element.toggleAttribute("data-narrow", entry.contentRect.width < 480)
      })
      observer.observe(element)
      return observer
    }),
    observer => Effect.sync(() => observer.disconnect()),
  )
)`,
      },
    ],
  },
  {
    slug: "ui",
    title: "Headless UI",
    summary: "Use @adeptus/ui to connect a keyboard-accessible switch in a layout to a project list on its child page.",
    group: "User interface",
    sections: [
      {
        id: "install-ui",
        title: "Install the UI package",
        body: "[Download Adeptus UI](/downloads/adeptus-ui-0.1.0.tgz) and place the archive next to your Quick start app’s `package.json`. The package shares the app’s copies of `@adeptus/core` and `effect`. You can import one control from a subpath such as `@adeptus/ui/switch`, or several from `@adeptus/ui`.",
        file: "Terminal",
        code: `npm install ./adeptus-ui-0.1.0.tgz`,
      },
      {
        id: "control-lifetime",
        title: "Create one control per layout",
        body: "A switch has a handle that connects its parts and manages event listeners. Create it in an Effect layer. The layout will own that layer, so the switch can survive a child navigation and release its resources when the layout closes. Give each control an ID that stays the same across server rendering and hydration.\n\nHere the source of truth is a `SubscriptionRef`. The switch callback writes to it synchronously. The switch and the list both subscribe to the same value.",
        file: "src/controls.ts",
        code: `import { Context, Effect, Layer, SubscriptionRef } from "effect"
import { Switch } from "@adeptus/ui/switch"

const makeFilters = Effect.gen(function* () {
  const archived = yield* SubscriptionRef.make(false)
  const toggle = yield* Switch.make({
    id: "show-archived",
    checked: false,
    onCheckedChange: next =>
      Effect.runSync(SubscriptionRef.set(archived, next)),
  })
  return { archived, toggle }
})

export class Filters extends Context.Service<
  Filters, Effect.Success<typeof makeFilters>
>()("projects/Filters") {
  static readonly layer = Layer.effect(Filters, makeFilters)
}`,
      },
      {
        id: "follow-changes",
        subsection: true,
        title: "Draw the switch and the list",
        body: "`uses` names the service to resolve. `follows` selects the refs that trigger a redraw and passes their values to the fourth argument. Wrap all parts of the controlled switch in `toggle.render` so they see the same checked state. The text gives the switch its accessible name.\n\nUse `attrs` for HTML attributes, including classes, and `slotProps` for a part’s own inputs, such as the value of a tab. For a switch that owns its state, use `defaultChecked` and follow `toggle.tick` to redraw after internal changes.",
        file: "src/views.ts",
        code: `import { Switch } from "@adeptus/ui/switch"
import { Page } from "@adeptus/core/web"
import { Filters } from "./controls"

const subscription = {
  uses: { filters: Filters },
  follows: ({ filters }: { filters: Filters["Service"] }) =>
    ({ checked: filters.archived }),
}

export const FilterSwitch = Page.component(
  { ...subscription, name: "FilterSwitch" },
  (_, { filters: { toggle } }, ui, { checked }) =>
    toggle.render({ checked }, () =>
      Switch.Root(ui, toggle, { attrs: { class: "filter" } },
        Switch.Thumb(ui, toggle, { attrs: { "aria-hidden": "true" } }),
        "Show archived",
      )
    ),
)

export const Projects = Page.component(
  { ...subscription, name: "Projects" },
  (_, _services, ui, { checked }) =>
    ui.el("ul", {},
      ui.el("li", {}, "Atlas"),
      ui.when(checked, () => ui.el("li", {}, "Beacon (archived)")),
    ),
)`,
      },
      {
        id: "provide-controls",
        subsection: true,
        title: "Provide the layer above both consumers",
        body: "Replace the app module with this code. The layout draws the switch beside its outlet and shares `Filters.layer` with the index page inside it. A page can also own a service. For one instance per project, use `provides: ({ params }) => Editor.layer(params.id)` on a page that declares an `id` parameter. Changing tabs via search fields keeps the editor. Navigating to another project creates a new one. Keep the Quick start browser entry.",
        file: "src/app.ts",
        code: `import { Route, Router } from "@adeptus/core"
import { Page, WebRouter } from "@adeptus/core/web"
import { Filters } from "./controls"
import { FilterSwitch, Projects } from "./views"
import "./filters.css"

const shell = Route.define({ id: "shell", provides: Filters.layer })
const list = Route.define({ id: "list" })
const tree = Route.tree([{ path: "/", layout: shell, index: list }])
class Site extends Router.Service<Site>()("projects/Site", tree) {}

const layout = Page.template(shell, (_, ui) =>
  ui.el("section", {},
    ui.el("h1", {}, "Projects"),
    FilterSwitch(ui, {}),
    ui.el("div", { "data-router-outlet": "" }),
  )
)
const projects = Page.template(list, (_, ui) => Projects(ui, {}))

export const app = WebRouter.define({
  router: Site,
  pages: {
    shell: { views: { ready: layout } },
    list: { views: { ready: projects } },
  },
})`,
      },
      {
        id: "style-and-test",
        title: "Style the checked state",
        body: "Import the base CSS before your styles. Style the control with its ARIA state so the visual indicator and the accessible state stay in sync. Run `npm run dev`, press Tab to focus Show archived, then press Space. The thumb should move, `aria-checked` should become `true`, and Beacon should appear. A second press hides it.",
        file: "src/filters.css",
        code: `@import "@adeptus/ui/layer.css";

.filter {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.6rem 1rem;
}
.filter > span {
  width: 2rem;
  height: 1.2rem;
  border: 1px solid;
  border-radius: 1rem;
}
.filter > span::before {
  content: "";
  display: block;
  margin: 0.1rem;
  width: 1rem;
  height: 1rem;
  background: currentColor;
  border-radius: 50%;
}
.filter[aria-checked="true"] > span::before {
  transform: translateX(0.8rem);
}`,
      },
    ],
  },
  {
    slug: "devtools",
    title: "DevTools",
    summary: "Inspect a component, trace a navigation, and check which tab is connected to the development server.",
    group: "Development",
    sections: [
      {
        id: "install-devtools",
        title: "Set up the inspector",
        body: "[Download DevTools](/downloads/adeptus-devtools-0.1.0.tgz) and [download Adeptus UI](/downloads/adeptus-ui-0.1.0.tgz). Place both archives next to the Quick start app’s `package.json`. If your app already uses `@adeptus/ui`, keep it in runtime dependencies and omit its archive from this command.",
        file: "Terminal",
        code: `npm install -D ./adeptus-ui-0.1.0.tgz ./adeptus-devtools-0.1.0.tgz`,
      },
      {
        id: "vite-bridge",
        subsection: true,
        title: "Add the Vite bridge",
        body: "The browser panel works on its own. Add the plugin for a separate inspector window, remote commands and MCP. This configuration serves a client-only app. For an existing SSR app, keep the other configuration and put `devtoolsBridge()` before `routerPlugin()` in the plugins array. Restart Vite after changing plugins.\n\nKeep the server on a trusted development host. Anyone who can reach the bridge may be able to read the journal, navigate connected tabs or invalidate data.",
        file: "vite.config.ts",
        code: `import { defineConfig } from "vite-plus"
import { devtoolsBridge } from "@adeptus/devtools/vite"

export default defineConfig({
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  plugins: [devtoolsBridge()],
})`,
      },
      {
        id: "client-layer",
        subsection: true,
        title: "Mount the panel in development",
        body: "Use the same root selector for the app and inspector. Pass Vite’s hot channel to connect the bridge. Keep any existing `provide`, `cache` or `hydrate` options in the call to `start`. Dispose the mount when Vite replaces this module.",
        file: "src/entry.client.ts",
        code: `/// <reference types="vite/client" />
import { Devtools } from "@adeptus/devtools"
import { start } from "@adeptus/core/web"
import { app } from "./app"

const running = await start(app, {
  root: "#view",
  devtools: import.meta.env.DEV
    ? Devtools.layer({ root: "#view", bridge: import.meta.hot })
    : undefined,
})

import.meta.hot?.dispose(() => running.dispose())`,
      },
      {
        id: "inspect",
        title: "Inspect a running app",
        body: "Run `npm run dev` and open the launcher in the page. Choose Pick and select a control in the app. Move through its ancestors with the arrow keys and press Enter to inspect one. Open Instances to find the active routes, templates and components.\n\nOn the voting board from Components and state, pick a vote button. The Vote component’s mount identity shows the project key. The state badge indicates private local state. DevTools shows the values of `follows` subscriptions and keeps `ui.state.value` private.",
      },
      {
        id: "timeline",
        subsection: true,
        title: "Trace a slow navigation",
        body: "Open Timeline and follow a link in a multi-page app. Select an event and choose Isolate chain to follow related operations within the recording. Compare when the destination committed with when the DOM changed. A later streamed resource may arrive after both events.\n\nInspect the source of a read before counting requests. A network event measures a fetcher call, which can still use the browser cache. Hide filters the view. Mute also removes future matches from this panel’s recording and trace export.",
      },
      {
        id: "bridge-check",
        title: "Connect an external tool",
        body: "With the app open, use the URL printed by Vite. The tabs endpoint lists connected browser sessions. An empty list means the bridge is running but has no connected tab. Check the development flag and hot channel. A 404 or HTML response usually means the plugin is missing or the request reached another server.",
        file: "Terminal",
        code: `curl http://localhost:5173/__adeptus/devtools/tabs`,
      },
      {
        id: "automation",
        subsection: true,
        title: "Read a trace from a tool",
        body: "The Agent tab shows the MCP endpoint, normally `/__adeptus/mcp`. Call `list_tabs` first. If several tabs are open, pass the selected `tabId` to `get_trace`. Use its cursor for the next read and pass a recorded `operationId` and `origin` to `get_chain` for related events.\n\nFor server or test recordings, import `@adeptus/devtools/headless` in the Node process and enable `devtoolsBridge({ headless: { token } })`. The token authorizes ingestion only. Keep it in the server environment. See `examples/weather/vite.config.ts` for the receiver and `scripts/review/devtools.mjs` for a producer that records an SSR request.",
      },
    ],
  },
]
